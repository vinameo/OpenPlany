"""Project settings of the OpenSpec workflow kit, read from openspec/workflow.toml.

gate.py and board.py import this module. Everything that differs between projects lives in
workflow.toml: the base branch, the owner who approves, the three agents, the ai-memory
routing, and the components with the command that checks each one.

Standard library only. Needs Python 3.11+ (tomllib).
"""

from __future__ import annotations

import fnmatch
import os
import re
import shlex
import socket
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

try:
    import tomllib
except ModuleNotFoundError:  # Python < 3.11
    sys.exit("openspec workflow: needs Python 3.11 or newer (tomllib)")

KIT_VERSION = "1.0.0"
ROLES = ("designer", "coder", "reviewer")

# Default patterns. workflow.toml [hygiene] can add to them (extra_*) or replace them.
DEFAULT_SKIP_PATTERNS = [
    r"\b(it|test|describe)\.only\(",          # JS/TS
    r"\b(it|test|describe)\.skip\(",
    r"\bxit\(|\bxdescribe\(",
    r"#\[ignore\]",                            # Rust
    r"@pytest\.mark\.skip",                    # Python
    r"\bskip:\s*(true|['\"])",                 # Dart test: skip: true / skip: 'reason'
    r"\bsolo:\s*true",                         # Dart test
    r"markTest(Skipped|Incomplete)\(",         # PHPUnit
    r"->(skip|only|todo)\(",                   # Pest
    r"#\[Group\(['\"]skip",
]
DEFAULT_DEBUG_PATTERNS = [
    r"\bconsole\.log\(",
    r"\bdebugger;",
    r"\bdbg!\(",
    r"\bdebugPrint\(",                         # Flutter
    r"(?<![\w>$:])(dd|dump|var_dump|ray)\(",   # PHP / Laravel
]
DEFAULT_TEST_FILE_PATTERNS = [
    r"(^|/)(tests?|__tests__|integration_test)/",
    r"[._-](test|spec)\.[a-z]+$",
    r"_test\.(py|rs|go|dart)$",
    r"(^|/)test_[^/]*\.py$",
    r"Test\.php$",
]
# A line that declares one test case (Dart, Flutter, JS/TS, Pest, PHPUnit, Python, Rust).
DEFAULT_TEST_DECL_PATTERNS = [
    r"^\s*(test|testWidgets|blocTest|it|describe|group)(\.each)?\s*\(",
    r"\bfunction\s+test\w*\s*\(",
    r"#\[Test\]|@test\b",
    r"^\s*(async\s+)?def\s+test\w*\s*\(",
    r"#\[(tokio::)?test\]",
]
# A line that checks a result. New tests need at least one; removing them needs a reason.
DEFAULT_ASSERT_PATTERNS = [
    r"\bexpect(Later|Async)?\s*\(",
    r"\bassert\w*\s*[(!]|^\s*assert\s",
    r"->assert\w*\s*\(|::assert\w*\s*\(|->expect\s*\(|->to[A-Z]\w*\s*\(",
    r"\bverify(Never)?\s*\(|\bthrowsA\b|\.should\b|pytest\.raises|\bfail\s*\(",
    r"\|\|\s*\{?\s*(echo [^;]*;\s*)?exit\s+[1-9]",
]
# Files the reviewer need not list under "Files read": lock files, binaries, generated code.
DEFAULT_NOT_READ_PATTERNS = [
    r"(^|/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|uv\.lock|poetry\.lock"
    r"|pubspec\.lock|composer\.lock|Podfile\.lock|Gemfile\.lock|go\.sum)$",
    r"\.(png|jpe?g|gif|webp|ico|icns|svg|mp3|mp4|wav|woff2?|ttf|otf|pdf|zip|jar|keystore)$",
    r"\.(g|freezed|mocks|gr|config)\.dart$",
    r"(^|/)(generated|\.dart_tool|build)/",
]
DEFAULT_SECRET_PATTERNS = [
    r"(^|/)\.env($|\.(?!example$|testing\.example$))",
    r"\.(pem|key|p12|jks|keystore|mobileprovision)$",
    r"id_rsa|id_ed25519",
    r"(^|/)key\.properties$",
]


class ConfigError(Exception):
    pass


@dataclass
class Agent:
    role: str
    agent: str          # ai-memory agent name, e.g. "antigravity-neon"
    tool: str           # how people call it, e.g. "Antigravity (Neon)"
    folder: str = ""    # its usual checkout, e.g. "~/Dev/MyApp-Review" (optional)

    @property
    def folder_name(self) -> str:
        return Path(os.path.expanduser(self.folder)).name if self.folder else ""


@dataclass
class Component:
    name: str
    paths: list[str]
    check: str | None
    requires: list[str] = field(default_factory=list)
    tools: list[str] = field(default_factory=list)
    setup: str = ""
    files_glob: str = ""   # only for checks that use {files}: which touched files to pass

    def match_len(self, f: str) -> int:
        """Length of the longest path of this component that contains f, 0 when none."""
        best = 0
        for p in self.paths:
            p = p.strip("/")
            if p in ("", "."):
                best = max(best, 1)
            elif f == p or f.startswith(p + "/"):
                best = max(best, len(p) + 1)
        return best


@dataclass
class Config:
    root: Path
    path: Path
    name: str
    base: str
    remote: str
    owner: str
    workspace: str
    project: str
    status_page: str
    agents: dict[str, Agent]
    components: list[Component]
    light_max_risk: int = 4
    strict_min_risk: int = 9
    check_timeout: int = 3600
    openspec_validate: bool = True
    skip_patterns: list[str] = field(default_factory=list)
    debug_patterns: list[str] = field(default_factory=list)
    test_file_patterns: list[str] = field(default_factory=list)
    not_read_patterns: list[str] = field(default_factory=list)
    secret_patterns: list[str] = field(default_factory=list)
    test_decl_patterns: list[str] = field(default_factory=list)
    assert_patterns: list[str] = field(default_factory=list)
    merge_into: str = ""   # branch approved changes are merged into (e.g. develop); "" = base

    def agent(self, role: str) -> Agent:
        return self.agents[role]

    def role_here(self) -> str | None:
        """Role whose configured folder has the same name as this checkout, None when unknown."""
        for role, a in self.agents.items():
            if a.folder_name and a.folder_name == self.root.name:
                return role
        return None

    def component_for(self, f: str) -> Component | None:
        best, comp = 0, None
        for c in self.components:
            n = c.match_len(f)
            if n > best:
                best, comp = n, c
        return comp

    def base_ref(self) -> str:
        """The base branch to diff against: the most advanced of <base> and <remote>/<base>."""
        return self.branch_ref(self.base, "base_branch")

    def merge_ref(self) -> str | None:
        """The branch approved changes are merged into (e.g. develop), or None if it does not exist yet."""
        try:
            return self.branch_ref(self.merge_into, "merge_branch")
        except ConfigError:
            return None

    def branch_ref(self, branch: str, key: str) -> str:
        """The most advanced of <branch> and <remote>/<branch>."""
        local, remote = branch, f"{self.remote}/{branch}"
        has_local, has_remote = _ref_exists(self.root, local), _ref_exists(self.root, remote)
        if has_local and has_remote:
            if _is_ancestor(self.root, local, remote):
                return remote
            return local
        if has_local:
            return local
        if has_remote:
            return remote
        raise ConfigError(f"neither '{local}' nor '{remote}' exists: set [project] {key} in "
                          f"{self.path.relative_to(self.root)}, or run git fetch")


def _ref_exists(root: Path, ref: str) -> bool:
    p = subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"], cwd=root,
                       capture_output=True, text=True)
    return p.returncode == 0


def _is_ancestor(root: Path, a: str, b: str) -> bool:
    return subprocess.run(["git", "merge-base", "--is-ancestor", a, b], cwd=root).returncode == 0


def repo_root(cwd: Path | None = None) -> Path:
    p = subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=cwd, capture_output=True, text=True)
    if p.returncode != 0:
        raise ConfigError("not inside a git repository")
    return Path(p.stdout.strip())


def _list(v, what: str) -> list[str]:
    if v is None:
        return []
    if isinstance(v, str):
        return [v]
    if isinstance(v, list) and all(isinstance(x, str) for x in v):
        return list(v)
    raise ConfigError(f"{what}: expected a string or a list of strings")


def _patterns(h: dict, key: str, default: list[str]) -> list[str]:
    base = _list(h.get(key), f"[hygiene] {key}") if key in h else list(default)
    pats = base + _list(h.get(f"extra_{key}"), f"[hygiene] extra_{key}")
    for p in pats:
        try:
            re.compile(p)
        except re.error as e:
            raise ConfigError(f"[hygiene] {key}: bad regular expression {p!r}: {e}") from None
    return pats


def load(root: Path | None = None) -> Config:
    root = root or repo_root()
    path = root / "openspec" / "workflow.toml"
    if not path.is_file():
        raise ConfigError(f"missing {path.relative_to(root)}: install the OpenSpec workflow kit first")
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as e:
        raise ConfigError(f"{path.relative_to(root)}: {e}") from None

    proj = data.get("project", {})
    mem = data.get("memory", {})
    review = data.get("review", {})
    hyg = data.get("hygiene", {})
    name = str(proj.get("name") or root.name)

    agents: dict[str, Agent] = {}
    for role in ROLES:
        a = data.get("agents", {}).get(role)
        if not a or not a.get("agent"):
            raise ConfigError(f"[agents.{role}] needs at least agent = \"<ai-memory agent name>\"")
        agents[role] = Agent(role, str(a["agent"]), str(a.get("tool") or a["agent"]), str(a.get("folder") or ""))

    comps: list[Component] = []
    seen: set[str] = set()
    for i, c in enumerate(data.get("components", [])):
        cname = str(c.get("name") or "")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", cname):
            raise ConfigError(f"[[components]] #{i + 1}: name must be lowercase letters, digits and '-'")
        if cname in seen:
            raise ConfigError(f"[[components]] name '{cname}' appears twice")
        seen.add(cname)
        paths = _list(c.get("path") or c.get("paths"), f"[[components]] {cname}: path")
        if not paths:
            raise ConfigError(f"[[components]] {cname}: needs path = \"<folder>/\"")
        check = c.get("check")
        comps.append(Component(
            name=cname,
            paths=paths,
            check=str(check) if check else None,
            requires=_list(c.get("requires"), f"[[components]] {cname}: requires"),
            tools=_list(c.get("tools"), f"[[components]] {cname}: tools"),
            setup=str(c.get("setup") or ""),
            files_glob=str(c.get("files") or ""),
        ))

    cfg = Config(
        root=root,
        path=path,
        name=name,
        base=str(proj.get("base_branch") or "main"),
        remote=str(proj.get("remote") or "origin"),
        owner=str(proj.get("owner") or "the owner"),
        merge_into=str(proj.get("merge_branch") or ""),
        workspace=str(mem.get("workspace") or "default"),
        project=str(mem.get("project") or name),
        status_page=str(mem.get("status_page") or f"status/{re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')}-changes.md"),
        agents=agents,
        components=comps,
        light_max_risk=int(review.get("light_max_risk", 4)),
        strict_min_risk=int(review.get("strict_min_risk", 9)),
        check_timeout=int(review.get("check_timeout_seconds", 3600)),
        openspec_validate=bool(review.get("openspec_validate", True)),
        skip_patterns=_patterns(hyg, "skip_patterns", DEFAULT_SKIP_PATTERNS),
        debug_patterns=_patterns(hyg, "debug_patterns", DEFAULT_DEBUG_PATTERNS),
        test_file_patterns=_patterns(hyg, "test_file_patterns", DEFAULT_TEST_FILE_PATTERNS),
        not_read_patterns=_patterns(hyg, "not_read_patterns", DEFAULT_NOT_READ_PATTERNS),
        secret_patterns=_patterns(hyg, "secret_patterns", DEFAULT_SECRET_PATTERNS),
        test_decl_patterns=_patterns(hyg, "test_decl_patterns", DEFAULT_TEST_DECL_PATTERNS),
        assert_patterns=_patterns(hyg, "assert_patterns", DEFAULT_ASSERT_PATTERNS),
    )
    if not 1 <= cfg.light_max_risk < cfg.strict_min_risk <= 10:
        raise ConfigError("[review] needs 1 <= light_max_risk < strict_min_risk <= 10")
    cfg.merge_into = cfg.merge_into or cfg.base
    return cfg


def files_arg(comp: Component, files: list[str]) -> str:
    """Shell-quoted list of the component's touched files for a check that uses {files}."""
    picked = [f for f in files if not comp.files_glob or fnmatch.fnmatch(f, comp.files_glob)]
    return " ".join(shlex.quote(f) for f in picked)


def hostname() -> str:
    return socket.gethostname()
