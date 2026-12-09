#!/usr/bin/env python3
"""Gate for the OpenSpec designer / coder / reviewer workflow (openspec/README.md).

It turns an agent's claims into evidence a machine can check:

  info           print the project settings (workflow.toml), standards status, and which role this checkout is
  standards      verify openspec/standards.md (S1–S10) and confirmed openspec/project-standards.md (PS1…)
  sync           check the change branch is clean, pulled and pushed (0/0 with <remote>/change/NNNN-<name>),
                 then release it with `git switch --detach` so other worktrees/agents can switch and pull
  checks         run the checks of every touched component, write a signed log to evidence/
  mutate         break one spot in the code on purpose, run a test, restore, record the result
  tickets        check tickets/ (format, dependency order, scenario coverage, tasks.md groups), step 2
                 (analysis.md with **Confirmed:**) and test-cases.md (black-box TC01… mapped to tickets)
  skeleton       print a verification.md / review.md round with every scenario, test case, ticket, file
                 and lesson already listed
  verify-spec    may an approved, spec-only change be merged into the merge branch now (step 3)
  verify-coder   check the coder's verification.md before READY_FOR_REVIEW
  verify-review  check the reviewer's review.md before sending the verdict
  verify-archive check the conditions for archiving and merging

Run from anywhere in the repository, on branch change/NNNN-<name>:

  python3 openspec/scripts/gate.py checks <name> --role coder
  python3 openspec/scripts/gate.py verify-coder <name>

Exit codes: 0 = pass, 1 = fail, 2 = wrong usage. Python 3.11+ standard library only.
"""

from __future__ import annotations

import argparse
import datetime as _dt
import hashlib
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wfconfig  # noqa: E402

GATE_VERSION = "kit-1"
FILL = "{{FILL}}"
OUTPUT_TAIL = 60
CHECKLIST = ["Spec", "Correctness", "Regressions", "Scope", "Safety", "Conventions", "Tests", "Honesty"]
CHECKLIST_MIN_CHARS = 40
LIGHT_CHECKLIST_MIN_CHARS = 20
ANALYSIS_SECTIONS = ("Tech stack", "System design", "System thinking", "Security")
BASELINE_STANDARD_COUNT = 10
PROJECT_STANDARDS_SECTIONS = (
    "Project profile",
    "Stack & architecture standards",
    "Domain & product standards",
    "Custom automated checks",
)
DATE_RE = r"(\d{4}-\d{2}-\d{2})"
ROLES = ("coder", "reviewer")
# Workflow files outside the change folder that a review round (lessons.md) or pre-approval setup
# (project-standards.md) may edit without counting as product code.
WORKFLOW_FILES = ("openspec/lessons.md", "openspec/project-standards.md")
WONT_FIX = re.compile(r"\b(won['’]t|will not) fix\b", re.I)
NOT_DONE = re.compile(r"\bnot done because\b", re.I)


# ---------------------------------------------------------------- helpers


def die(msg: str, code: int = 2) -> None:
    print(f"gate: {msg}", file=sys.stderr)
    sys.exit(code)


try:
    CFG = wfconfig.load()
except wfconfig.ConfigError as e:
    die(str(e))
ROOT = CFG.root


def git(*args: str, check: bool = True) -> str:
    proc = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)
    if check and proc.returncode != 0:
        die(f"git {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc.stdout


def base_ref() -> str:
    try:
        return CFG.base_ref()
    except wfconfig.ConfigError as e:
        die(str(e))
    return ""


def norm(text: str) -> str:
    """Compare ignoring case, extra spaces, backticks, asterisks and Unicode form."""
    text = unicodedata.normalize("NFC", text).lower()
    text = text.replace("`", "").replace("*", "")
    return re.sub(r"\s+", " ", text).strip()


def now() -> str:
    return _dt.datetime.now().astimezone().isoformat(timespec="seconds")


def strip_ansi(text: str) -> str:
    return re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", text)


@dataclass
class Change:
    name: str
    dir: Path

    @property
    def rel(self) -> str:
        return str(self.dir.relative_to(ROOT))

    def file(self, name: str) -> Path:
        return self.dir / name

    def read(self, name: str) -> str:
        p = self.file(name)
        return p.read_text(encoding="utf-8") if p.exists() else ""

    def evidence(self, round_no: int, kind: str) -> Path:
        return self.dir / "evidence" / f"round-{round_no}-{kind}.txt"


def load_change(name: str) -> Change:
    d = ROOT / "openspec" / "changes" / name
    if not d.is_dir():
        die(f"no folder openspec/changes/{name} (on the change branch? pulled?)")
    return Change(name, d)


def current_branch() -> str:
    return git("branch", "--show-current").strip()


def is_change_branch(name: str) -> bool:
    return re.fullmatch(rf"change/\d{{4}}-{re.escape(name)}", current_branch()) is not None


def local_change_branches(name: str) -> list[str]:
    pat = re.compile(rf"change/\d{{4}}-{re.escape(name)}")
    return [b for b in git("for-each-ref", "--format=%(refname:short)", "refs/heads/change/").split()
            if pat.fullmatch(b)]


def active_change_branch(name: str) -> str | None:
    """Return change/NNNN-<name> when checked out, or when HEAD is detached at its tip."""
    if is_change_branch(name):
        return current_branch()
    if not current_branch():
        matches = local_change_branches(name)
        if len(matches) == 1 and resolve("HEAD") == resolve(matches[0]):
            return matches[0]
    return None


def find_change_branch(name: str) -> str:
    """Like require_change_branch_name, but also accepts detached HEAD sitting at change/NNNN-<name>."""
    if is_change_branch(name):
        return current_branch()
    br = current_branch()
    if br:
        die(f"must be on branch change/NNNN-{name} (or detached at its tip), currently on '{br}'")
    matches = local_change_branches(name)
    if len(matches) != 1:
        die(f"no unique local branch change/NNNN-{name} found (run `git fetch {CFG.remote}` and `git switch change/NNNN-{name}`)")
    target = matches[0]
    head, tip = resolve("HEAD") or "", resolve(target) or ""
    if head != tip:
        die(f"detached HEAD ({head[:8]}) is not at {target} ({tip[:8]}); "
            f"run `git fetch {CFG.remote} && git switch {target} && git pull --ff-only {CFG.remote} {target}` first")
    return target


def worktree_holders(branch: str) -> list[str]:
    """Paths of worktrees sharing this .git repository that currently have `branch` checked out."""
    holders: list[str] = []
    cur_wt = ""
    target = f"refs/heads/{branch}"
    for line in git("worktree", "list", "--porcelain", check=False).splitlines() + [""]:
        if not line:
            cur_wt = ""
            continue
        k, _, v = line.partition(" ")
        if k == "worktree":
            cur_wt = v
        elif k == "branch" and v == target and cur_wt:
            holders.append(cur_wt)
    return holders


def require_change_branch_name(name: str) -> None:
    br = current_branch()
    if not is_change_branch(name):
        matches = local_change_branches(name)
        target = matches[0] if len(matches) == 1 else f"change/NNNN-{name}"
        hint = (f" — re-enter it first: git fetch {CFG.remote} && git switch {target} "
                f"&& git pull --ff-only {CFG.remote} {target}") if not br else ""
        die(f"must be on branch {target}, currently on '{br or 'detached HEAD'}'{hint}")


def require_change_branch(ch: Change) -> None:
    require_change_branch_name(ch.name)


def require_role_folder(role: str) -> None:
    """Refuse a role's command in a checkout configured for another role."""
    here = CFG.role_here()
    if here and here != role:
        a = CFG.agent(role)
        die(f"this checkout ({ROOT.name}) belongs to the {here}; run --role {role} in "
            f"{a.folder or 'the ' + role + ' checkout'} (openspec/workflow.toml [agents.{role}])")


def resolve(sha: str) -> str | None:
    proc = subprocess.run(["git", "rev-parse", "--verify", "--quiet", f"{sha}^{{commit}}"], cwd=ROOT,
                          capture_output=True, text=True)
    return proc.stdout.strip() if proc.returncode == 0 else None


def is_ancestor(a: str, b: str) -> bool:
    return subprocess.run(["git", "merge-base", "--is-ancestor", a, b], cwd=ROOT,
                          capture_output=True, text=True).returncode == 0


_FETCHED = False


def fetch_remote() -> None:
    """Refresh remote-tracking refs once per gate run when the configured remote is reachable."""
    global _FETCHED
    if _FETCHED or CFG.remote not in git("remote", check=False).split():
        return
    _FETCHED = True
    try:
        subprocess.run(["git", "fetch", "--quiet", CFG.remote], cwd=ROOT,
                       capture_output=True, text=True, timeout=15)
    except subprocess.TimeoutExpired:
        pass


def remote_sync_errors(*, require_remote: bool, require_pushed: bool, require_clean: bool = False,
                       branch: str | None = None) -> list[str]:
    """Check <branch> (default: current branch) against <remote>/<branch> (pull at start, push at end)."""
    errs: list[str] = []
    br = branch or current_branch()
    if not br:
        return errs
    if require_clean and git("status", "--porcelain").strip():
        errs.append("uncommitted changes: commit and push the branch first")
    fetch_remote()
    upstream = f"{CFG.remote}/{br}"
    if not resolve(upstream):
        if require_remote:
            errs.append(f"the branch is not pushed: git push -u {CFG.remote} {br}")
        return errs
    local_ref = br if resolve(br) else "HEAD"
    ahead = int(git("rev-list", "--count", f"{upstream}..{local_ref}").strip() or "0")
    behind = int(git("rev-list", "--count", f"{local_ref}..{upstream}").strip() or "0")
    if behind and ahead:
        errs.append(f"{br} diverged from {upstream} ({ahead} local, {behind} remote): "
                    f"stop and tell {CFG.owner}; never force-push, rebase or reset")
    elif behind:
        errs.append(f"{br} is behind {upstream} by {behind} commit(s): "
                    f"run `git fetch {CFG.remote} && git switch {br} && git pull --ff-only {CFG.remote} {br}` first")
    elif ahead and require_pushed:
        errs.append(f"the branch is not pushed ({ahead} local commit(s) ahead of {upstream}): "
                    f"git push {CFG.remote} {br}")
    return errs


def diff_files(rev_range: str) -> list[str]:
    return [f for f in git("diff", "--name-only", rev_range).splitlines() if f]


def change_files(ch: Change, upto: str = "HEAD") -> list[str]:
    """Files changed against the base branch, except the change's own folder."""
    return [f for f in diff_files(f"{base_ref()}...{upto}")
            if not f.startswith(ch.rel + "/") and f not in WORKFLOW_FILES]


def code_changed_since(ch: Change, sha: str) -> list[str]:
    """Files outside the change folder modified after commit sha (the commit the checks ran on)."""
    return [f for f in diff_files(f"{sha}..HEAD") if not f.startswith(ch.rel + "/") and f not in WORKFLOW_FILES]


def dirty_outside_change(ch: Change) -> list[str]:
    out = []
    for line in git("status", "--porcelain", "--untracked-files=all").splitlines():
        path = line[3:].split(" -> ")[-1].strip('"')
        if not path.startswith(ch.rel + "/") and path not in WORKFLOW_FILES:
            out.append(line)
    return out


def any_match(patterns: list[str], text: str) -> bool:
    return any(re.search(p, text) for p in patterns)


# ------------------------------------------------------------- markdown


def split_rounds(text: str) -> dict[int, str]:
    rounds: dict[int, str] = {}
    parts = re.split(r"^## Round (\d+)\b[^\n]*\n", text, flags=re.MULTILINE)
    for i in range(1, len(parts) - 1, 2):
        rounds[int(parts[i])] = parts[i + 1]
    return rounds


def sections(round_text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    parts = re.split(r"^### ([^\n]+)\n", round_text, flags=re.MULTILINE)
    for i in range(1, len(parts) - 1, 2):
        out[parts[i].strip()] = parts[i + 1]
    return out


def section(round_text: str, prefix: str) -> str | None:
    want = norm(prefix)
    for title, body in sections(round_text).items():
        if norm(title).startswith(want):
            return body
    return None


def field_value(text: str, label: str) -> str | None:
    m = re.search(rf"^\*\*{re.escape(label)}:\*\*\s*(.+)$", text, flags=re.MULTILINE)
    return m.group(1).strip() if m else None


def first_sha(text: str | None) -> str | None:
    if not text:
        return None
    m = re.search(r"\b[0-9a-f]{7,40}\b", text)
    return m.group(0) if m else None


def scenarios(ch: Change) -> list[tuple[str, str]]:
    out = []
    for spec in sorted((ch.dir / "specs").rglob("spec.md")):
        cap = str(spec.parent.relative_to(ch.dir / "specs"))
        for m in re.finditer(r"^####\s+Scenario:\s*(.+?)\s*$", spec.read_text(encoding="utf-8"), flags=re.MULTILINE):
            out.append((cap, m.group(1)))
    return out


def lessons() -> list[tuple[str, str]]:
    p = ROOT / "openspec" / "lessons.md"
    if not p.exists():
        return []
    return re.findall(r"^- \*\*(L\d+)\.?\*\*\s*(.+)$", p.read_text(encoding="utf-8"), flags=re.MULTILINE)


def risk_score(proposal: str) -> int:
    """Risk 1-10 from the '**Risk:** N/10' line. Missing or malformed counts as 10."""
    m = re.search(r"^\*\*Risk:\*\*\s*`?(\d{1,2})\b", proposal, flags=re.MULTILINE | re.I)
    if not m:
        return 10
    v = int(m.group(1))
    return v if 1 <= v <= 10 else 10


def risk(ch: Change) -> int:
    return risk_score(ch.read("proposal.md"))


def review_needs(lvl: int) -> tuple[int, int, int]:
    """(hypotheses under 'Attempts to disprove', mutations, minimum characters per Checklist line)."""
    if lvl >= CFG.strict_min_risk:
        return 5, 2, CHECKLIST_MIN_CHARS
    if lvl <= CFG.light_max_risk:
        return 2, 1, LIGHT_CHECKLIST_MIN_CHARS
    return 3, 1, CHECKLIST_MIN_CHARS


def review_level(lvl: int) -> str:
    return "strict" if lvl >= CFG.strict_min_risk else "light" if lvl <= CFG.light_max_risk else "normal"


def review_task_ids(ch: Change, round_no: int) -> list[str]:
    return re.findall(rf"^\s*- \[[ xX]\] (R{round_no}\.\d+)\b", ch.read("tasks.md"), flags=re.MULTILINE)


def unchecked_tasks(ch: Change) -> list[str]:
    return re.findall(r"^\s*- \[ \] (R?\d+\.\d+)\b", ch.read("tasks.md"), flags=re.MULTILINE)


def mentions(text: str, token: str) -> bool:
    return re.search(rf"(?<![\w.]){re.escape(token)}(?![\w]|\.\d)", text) is not None


def contains_norm(haystack: str, needle: str) -> bool:
    return norm(needle) in norm(haystack)


# --------------------------------------------------------------- tickets

TICKET_FILE = re.compile(r"^(\d{2})-[a-z0-9][a-z0-9-]*\.md$")
TICKET_STATUSES = ("todo", "doing", "done")


@dataclass
class Ticket:
    id: str  # "T01"
    num: int
    path: Path
    text: str
    title: str = ""
    status: str = ""
    blocked_by: list[str] = field(default_factory=list)
    prefactor: bool = False
    scenario_lines: list[str] = field(default_factory=list)
    criteria: list[tuple[bool, str]] = field(default_factory=list)

    @property
    def criteria_done(self) -> int:
        return sum(1 for ok, _ in self.criteria if ok)


def md_section(text: str, title: str) -> str:
    """Body of section '## <title>' (up to the next '## ')."""
    parts = re.split(r"^## ([^\n]+)\n", text, flags=re.MULTILINE)
    for i in range(1, len(parts) - 1, 2):
        if norm(parts[i]).startswith(norm(title)):
            return parts[i + 1]
    return ""


def parse_ticket(path: Path, text: str) -> Ticket:
    m = re.match(r"(\d{2})-", path.name)
    num = int(m.group(1)) if m else 0
    t = Ticket(id=f"T{num:02d}", num=num, path=path, text=text)
    h = re.search(r"^# (T\d{2}):\s*(.+?)\s*$", text, flags=re.MULTILINE)
    t.title = h.group(2) if h else ""
    t.status = (field_value(text, "Status") or "").strip("` ").split(" ")[0].lower()
    t.blocked_by = re.findall(r"\bT\d{2}\b", field_value(text, "Blocked by") or "")
    t.prefactor = "prefactor" in norm(field_value(text, "Type") or "")
    t.scenario_lines = [s.strip() for s in re.findall(r"^\s*-\s+(.+)$", md_section(text, "Scenarios"), flags=re.MULTILINE)]
    t.criteria = [(mark.lower() == "x", body.strip())
                  for mark, body in re.findall(r"^\s*- \[([ xX])\]\s*(.+)$", md_section(text, "Acceptance criteria"),
                                               flags=re.MULTILINE)]
    return t


def ticket_list(ch: Change) -> list[Ticket] | None:
    """None when the change has no tickets/ folder."""
    d = ch.dir / "tickets"
    if not d.is_dir():
        return None
    return [parse_ticket(p, p.read_text(encoding="utf-8")) for p in sorted(d.glob("*.md"))]


def scenario_for(entry: str, scen: list[tuple[str, str]]) -> tuple[str, str] | None:
    """A '- <capability>: <Scenario>' line (capability optional) -> the scenario in specs/."""
    e = norm(entry)
    for cap, name in scen:
        if e == norm(name) or e == norm(f"{cap}: {name}"):
            return cap, name
    return None


def ticket_frontier(tickets: list[Ticket]) -> list[Ticket]:
    done = {t.id for t in tickets if t.status == "done"}
    return [t for t in tickets if t.status != "done" and all(b in done for b in t.blocked_by)]


def ticket_commits(tickets: list[Ticket]) -> dict[str, list[str]]:
    """Commits on the branch (against the base) whose subject names TNN."""
    log = git("log", "--format=%h %s", f"{base_ref()}..HEAD").splitlines()
    return {t.id: [c.split(" ", 1)[0] for c in log if mentions(c.split(" ", 1)[-1], t.id)] for t in tickets}


def strip_progress(text: str) -> str:
    """Ticket text without what the coder may change: the Status line and the tick marks."""
    text = re.sub(r"^\*\*Status:\*\*.*$", "", text, flags=re.MULTILINE)
    return re.sub(r"^(\s*- )\[[xX]\]", r"\1[ ]", text, flags=re.MULTILINE).strip()


def is_final_group(heading: str) -> bool:
    h = norm(heading)
    return "self-review" in h or "self review" in h


def check_ticket_design(rep: Report, ch: Change, tickets: list[Ticket]) -> None:
    """Tickets well formed, dependencies backwards, every scenario covered, tasks.md grouped by ticket."""
    if not tickets:
        rep.err(f"{ch.rel}/tickets/ has no tickets")
        return
    scen = scenarios(ch)
    covered: set[tuple[str, str]] = set()
    seen: set[str] = set()
    comp_names = {c.name for c in CFG.components}
    for i, t in enumerate(tickets, start=1):
        where = f"tickets/{t.path.name}"
        if not TICKET_FILE.match(t.path.name):
            rep.err(f"{where}: file name must be NN-<slug>.md (lowercase, digits, hyphens)")
        elif t.num != i:
            rep.err(f"{where}: ticket numbers must run from 01 without gaps, expected {i:02d}")
        h = re.search(r"^# (T\d{2}):", t.text, flags=re.MULTILINE)
        if not h or h.group(1) != t.id:
            rep.err(f"{where}: first line must be '# {t.id}: <title>'")
        if t.status not in TICKET_STATUSES:
            rep.err(f"{where}: **Status:** must be todo, doing or done")
        if field_value(t.text, "Blocked by") is None:
            rep.err(f"{where}: missing **Blocked by:** line (write 'none' when it can start right away)")
        for b in t.blocked_by:
            if b not in seen:
                rep.err(f"{where}: blocked by {b}, but a ticket may only depend on lower-numbered tickets")
        comps = field_value(t.text, "Components")
        if not comps:
            rep.err(f"{where}: missing **Components:** ({', '.join(sorted(comp_names)) or 'see workflow.toml'})")
        elif comp_names:
            unknown = [c for c in re.split(r"[,\s]+", comps.strip("` ")) if c and c not in comp_names]
            if unknown:
                rep.err(f"{where}: **Components:** {', '.join(unknown)} not in workflow.toml "
                        f"({', '.join(sorted(comp_names))})")
        if not md_section(t.text, "What").strip():
            rep.err(f"{where}: missing section '## What'")
        if not t.criteria:
            rep.err(f"{where}: section '## Acceptance criteria' needs at least one '- [ ] …' line")
        if not t.scenario_lines and not t.prefactor:
            rep.err(f"{where}: section '## Scenarios' is empty. Every ticket covers scenarios, "
                    "except a prefactor ticket (**Type:** prefactor)")
        for line in t.scenario_lines:
            hit = scenario_for(line, scen)
            if hit:
                covered.add(hit)
            else:
                rep.err(f"{where}: scenario '{line}' is not in specs/ (write '<capability>: <scenario name>')")
        seen.add(t.id)
    for cap, name in scen:
        if (cap, name) not in covered:
            rep.err(f"scenario '{name}' ({cap}) is in no ticket")
    headings = re.findall(r"^##\s+(.+)$", ch.read("tasks.md"), flags=re.MULTILINE)
    for t in tickets:
        if not any(mentions(h, t.id) for h in headings):
            rep.err(f"tasks.md has no group '## <n>. {t.id} — …' for {t.id}")
    for h in headings:
        if re.match(r"\d+\.", h) and not re.search(r"\bT\d{2}\b", h) and not is_final_group(h):
            rep.err(f"tasks.md: group '## {h}' belongs to no ticket. Every numbered group names one TNN, "
                    "except the last group 'Testing & self-review'")
    if headings and not any(is_final_group(h) for h in headings):
        rep.err("tasks.md: the last group must be '## <n>. Testing & self-review'")


def approval_date(ch: Change) -> str | None:
    m = re.search(rf"^\*\*Approved:\*\*\s*{DATE_RE}", ch.read("proposal.md"), flags=re.MULTILINE)
    return m.group(1) if m else None


def approval_commit(ch: Change) -> str | None:
    """Latest commit on the branch that changed the **Approved:** line of proposal.md."""
    out = git("log", "--format=%H", "-G", r"^\*\*Approved:\*\*", f"{base_ref()}..HEAD", "--",
              f"{ch.rel}/proposal.md", check=False).split()
    return out[0] if out else None


def analysis_confirmed_on(text: str) -> str | None:
    """Date of the '**Confirmed:** YYYY-MM-DD' line of analysis.md (step 2, technical analysis)."""
    m = re.search(rf"^\*\*Confirmed:\*\*\s*{DATE_RE}", text, flags=re.MULTILINE)
    return m.group(1) if m else None


def check_analysis(rep: Report, ch: Change) -> None:
    """Step 2: the owner approves the spec (**Approved:**) only after confirming analysis.md (**Confirmed:**)."""
    text = ch.read("analysis.md")
    approved = approval_date(ch)
    if not approved:
        if not text:
            print(f"step 2: no {ch.rel}/analysis.md yet (the designer analyses before {CFG.owner} approves)")
        elif not analysis_confirmed_on(text):
            print("step 2: analysis.md has no **Confirmed:** line yet, so **Approved:** may not be set")
        return
    if not text:
        rep.err(f"proposal.md has **Approved:** but {ch.rel}/analysis.md is missing (step 2, technical analysis)")
        return
    confirmed = analysis_confirmed_on(text)
    if not confirmed:
        rep.err("proposal.md has **Approved:** but analysis.md has no '**Confirmed:** YYYY-MM-DD' line")
    elif confirmed > approved:
        rep.err(f"approved ({approved}) before the analysis was confirmed ({confirmed})")
    for title in ANALYSIS_SECTIONS:
        if not re.search(rf"^##\s+{re.escape(title)}\b", text, flags=re.MULTILINE | re.IGNORECASE):
            rep.err(f"analysis.md is missing section '## {title}'")
    sha = approval_commit(ch)
    if sha:
        then = subprocess.run(["git", "show", f"{sha}:{ch.rel}/analysis.md"], cwd=ROOT, capture_output=True, text=True)
        if not analysis_confirmed_on(then.stdout):
            rep.err(f"the commit that set **Approved:** ({sha[:8]}) has no confirmed analysis.md")


# --------------------------------------------------------------- standards

PS_RULE_RE = re.compile(r"^\s*-\s*\*\*PS(\d+)\.\*\*\s+(\S.+)$", re.MULTILINE)
DRAFT_STATUS_RE = re.compile(r"^\*\*Status:\*\*\s*DRAFT\b", re.MULTILINE | re.IGNORECASE)
TEMPLATE_PLACEHOLDER_RE = re.compile(r"\{\{[A-Z_]+\}\}|\(Draft placeholder|\(fill with `openspec-setup-standards`")


def strip_html_comments(text: str) -> str:
    return re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)


def baseline_standards_errors(text: str) -> list[str]:
    if not text.strip():
        return ["openspec/standards.md is missing or empty (re-run the kit installer)"]
    clean = strip_html_comments(text)
    missing = [f"S{i}" for i in range(1, BASELINE_STANDARD_COUNT + 1)
               if not re.search(rf"^##\s+S{i}\.\s+\S", clean, flags=re.MULTILINE)]
    return [f"openspec/standards.md is missing baseline section(s): {', '.join(missing)}"] if missing else []


def parse_project_standards(text: str) -> tuple[list[tuple[str, str]], list[str], str | None]:
    """Return ([(PS1, rule_text), ...], errors, confirmed_date)."""
    if not text.strip():
        return [], ["file is missing or empty"], None
    clean = strip_html_comments(text)
    errs: list[str] = []
    confirmed = analysis_confirmed_on(clean)
    if DRAFT_STATUS_RE.search(clean):
        errs.append("still marked '**Status:** DRAFT' (run openspec-setup-standards with the owner)")
    if TEMPLATE_PLACEHOLDER_RE.search(clean):
        errs.append("still contains template placeholders (fill every section with openspec-setup-standards)")
    for title in PROJECT_STANDARDS_SECTIONS:
        if not re.search(rf"^##\s+{re.escape(title)}\b", clean, flags=re.MULTILINE | re.IGNORECASE):
            errs.append(f"missing section '## {title}'")
    matches = [(int(m.group(1)), m.group(2).strip()) for m in PS_RULE_RE.finditer(clean)]
    rules = [(f"PS{n}", body) for n, body in matches]
    if not matches:
        errs.append("needs at least one numbered project standard (`- **PS1.** <rule>`)")
    else:
        nums = [n for n, _ in matches]
        expected = list(range(1, len(nums) + 1))
        if nums != expected:
            errs.append(f"PS rules must be numbered sequentially from PS1 without gaps or duplicates (found {', '.join(f'PS{n}' for n in nums)})")
    if not confirmed:
        errs.append(f"has no '**Confirmed:** YYYY-MM-DD' line from {CFG.owner} (openspec-setup-standards)")
    return rules, errs, confirmed


def read_repo_file(rel: str) -> str:
    p = ROOT / rel
    return p.read_text(encoding="utf-8") if p.is_file() else ""


def check_project_standards(rep: Report, ch: Change | None = None, *, require: bool = False) -> list[tuple[str, str]]:
    """Verify openspec/standards.md (always) and openspec/project-standards.md (required once approved or in `gate standards`)."""
    for e in baseline_standards_errors(read_repo_file("openspec/standards.md")):
        rep.err(e)
    raw = read_repo_file("openspec/project-standards.md")
    approved = approval_date(ch) if ch else None
    must = require or bool(approved)
    rules, errs, confirmed = parse_project_standards(raw)
    if not must:
        if not raw.strip():
            print(f"project standards: no openspec/project-standards.md yet (run openspec-setup-standards before {CFG.owner} approves)")
            return []
        if not confirmed:
            print(f"project standards: openspec/project-standards.md has no **Confirmed:** line yet, so **Approved:** may not be set (openspec-setup-standards)")
            return rules
        for e in errs:
            rep.err(f"openspec/project-standards.md: {e}")
        return rules
    if not raw.strip():
        rep.err(f"openspec/project-standards.md is missing (run openspec-setup-standards with {CFG.owner} before approving)")
        return []
    for e in errs:
        rep.err(f"openspec/project-standards.md: {e}")
    if ch and approved:
        sha = approval_commit(ch)
        then = (subprocess.run(["git", "show", f"{sha}:openspec/project-standards.md"], cwd=ROOT,
                               capture_output=True, text=True) if sha else None)
        if then is not None and then.returncode == 0:
            # project-standards.md already existed when **Approved:** was set: it must have been confirmed then
            if confirmed and confirmed > approved:
                rep.err(f"approved ({approved}) before openspec/project-standards.md was confirmed ({confirmed})")
            _, then_errs, then_conf = parse_project_standards(then.stdout)
            if not then_conf or then_errs:
                rep.err(f"the commit that set **Approved:** ({sha[:8]}) has no valid confirmed openspec/project-standards.md")
    return rules


def check_standards_handoff(rep: Report, ch: Change) -> None:
    """verify-coder: baseline and project standards must remain valid and unchanged after approval."""
    check_project_standards(rep, ch, require=True)
    sha = approval_commit(ch)
    if not sha:
        return
    for rel in ("openspec/standards.md", "openspec/project-standards.md"):
        cur = read_repo_file(rel)
        before = subprocess.run(["git", "show", f"{sha}:{rel}"], cwd=ROOT, capture_output=True, text=True)
        if cur and before.returncode == 0 and before.stdout.strip() != cur.strip():
            rep.err(f"{rel} changed after approval ({sha[:8]}); the coder must never edit engineering standards")


# ------------------------------------------------------------ test cases

TC_ID_RE = re.compile(r"^TC(\d{2,})$")
TC_MODES = ("auto", "manual")
TC_CATEGORIES = ("happy", "boundary", "edge", "error", "security", "regression", "smoke")


@dataclass
class TestCase:
    id: str
    num: int
    tickets: list[str]
    mode: str
    category: str
    scenario: str
    given: str
    expect: str


def parse_test_cases(text: str) -> tuple[list[TestCase], list[str]]:
    """Parse Markdown table rows of test-cases.md -> (cases, malformed-row errors)."""
    cases: list[TestCase] = []
    bad: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line.startswith("|"):
            continue
        cells = [c.replace(r"\|", "|").strip() for c in re.split(r"(?<!\\)\|", line.strip("|"))]
        if not cells or all(re.fullmatch(r"[:\-\s]*", c) for c in cells):
            continue
        first = norm(cells[0])
        if first in ("id", "tc", "case", "#"):
            continue
        if len(cells) != 7:
            bad.append(f"test-cases.md: row must have 7 columns "
                       f"(ID | Ticket | Mode | Category | Scenario | Input / Precondition | Expected result): "
                       f"{line[:80]}")
            continue
        cid = cells[0].strip("` *").upper()
        m = TC_ID_RE.match(cid)
        tids = re.findall(r"\bT\d{2}\b", cells[1].upper())
        mode = cells[2].strip("` *").lower()
        cat = cells[3].strip("` *").lower()
        scen_raw = cells[4].strip()
        scen = "" if norm(scen_raw) in ("", "-", "—", "–", "none", "n/a") else scen_raw
        cases.append(TestCase(
            id=cid,
            num=int(m.group(1)) if m else 0,
            tickets=tids,
            mode=mode,
            category=cat,
            scenario=scen,
            given=cells[5].strip(),
            expect=cells[6].strip(),
        ))
    return cases, bad


def check_test_cases_design(rep: Report, ch: Change, tcs: list[TestCase], bad_rows: list[str],
                            tickets: list[Ticket]) -> None:
    """Black-box test-cases.md: well formed, covers every scenario and ticket, meets risk minimums."""
    for b in bad_rows:
        rep.err(b)
    if not tcs:
        if not bad_rows:
            rep.err(f"{ch.rel}/test-cases.md has no TC01… rows")
        return
    scen = scenarios(ch)
    known_tickets = {t.id for t in tickets}
    covered_scen: set[tuple[str, str]] = set()
    covered_tickets: set[str] = set()
    for i, tc in enumerate(tcs, start=1):
        where = f"test-cases.md {tc.id or f'row {i}'}"
        if not TC_ID_RE.match(tc.id):
            rep.err(f"{where}: ID must be TC01, TC02, …")
        elif tc.num != i:
            rep.err(f"{where}: IDs must run from TC01 without gaps, expected TC{i:02d}")
        if tc.mode not in TC_MODES:
            rep.err(f"{where}: Mode must be 'auto' or 'manual' (got {tc.mode!r})")
        if tc.category not in TC_CATEGORIES:
            rep.err(f"{where}: Category must be one of {', '.join(TC_CATEGORIES)} (got {tc.category!r})")
        if tc.mode == "auto" and not tc.tickets:
            rep.err(f"{where}: 'auto' test case must name at least one ticket (T01, …) in the Ticket column")
        unknown = [tid for tid in tc.tickets if known_tickets and tid not in known_tickets]
        if unknown:
            rep.err(f"{where}: unknown ticket(s) {', '.join(unknown)} (known: {', '.join(sorted(known_tickets))})")
        covered_tickets.update(tc.tickets)
        if tc.scenario:
            hit = scenario_for(tc.scenario, scen)
            if hit:
                covered_scen.add(hit)
            else:
                rep.err(f"{where}: scenario '{tc.scenario}' is not in specs/ (write '<capability>: <scenario name>' or '—')")
        if FILL in tc.given or len(tc.given) < 8:
            rep.err(f"{where}: 'Input / Precondition' must state a concrete input or state (at least 8 characters)")
        if FILL in tc.expect or len(tc.expect) < 8:
            rep.err(f"{where}: 'Expected result' must state a concrete observable outcome (at least 8 characters)")
    for cap, name in scen:
        if (cap, name) not in covered_scen:
            rep.err(f"test-cases.md: scenario '{name}' ({cap}) has no test case")
    for t in tickets:
        if not t.prefactor and t.id not in covered_tickets:
            rep.err(f"test-cases.md: {t.id} ({t.title}) has no test case assigned to it")
    lvl = risk(ch)
    cats = {tc.category for tc in tcs}
    if lvl >= CFG.strict_min_risk:
        if len(tcs) < 5:
            rep.err(f"test-cases.md: strict risk ({lvl}/10) needs at least 5 test cases, has {len(tcs)}")
        if "happy" not in cats or not (cats & {"boundary", "edge", "error"}) or "security" not in cats:
            rep.err(f"test-cases.md: strict risk ({lvl}/10) needs 'happy', 'boundary'/'edge'/'error', and 'security' cases")
    elif lvl > CFG.light_max_risk:
        if len(tcs) < 3:
            rep.err(f"test-cases.md: normal risk ({lvl}/10) needs at least 3 test cases, has {len(tcs)}")
        if "happy" not in cats or not (cats & {"boundary", "edge", "error", "security"}):
            rep.err(f"test-cases.md: normal risk ({lvl}/10) needs both 'happy' and negative/boundary ('boundary', 'edge', "
                    f"'error' or 'security') cases")


def check_test_cases(rep: Report, ch: Change, tickets: list[Ticket], *, require: bool = False) -> list[TestCase]:
    """Step 2/3: test-cases.md is required before **Approved:** (or when require=True) and validated whenever present."""
    raw = ch.read("test-cases.md")
    approved = approval_date(ch)
    if not raw:
        if approved:
            rep.err(f"proposal.md has **Approved:** but {ch.rel}/test-cases.md is missing "
                    "(write black-box test cases before approval)")
        elif require:
            rep.err(f"missing {ch.rel}/test-cases.md: the designer writes black-box test cases before approval")
        else:
            print(f"step 2: no {ch.rel}/test-cases.md yet (write black-box test cases before {CFG.owner} approves)")
        return []
    tcs, bad = parse_test_cases(raw)
    check_test_cases_design(rep, ch, tcs, bad, tickets)
    if approved:
        sha = approval_commit(ch)
        if sha:
            then = subprocess.run(["git", "show", f"{sha}:{ch.rel}/test-cases.md"], cwd=ROOT,
                                  capture_output=True, text=True)
            if then.returncode != 0 or not parse_test_cases(then.stdout)[0]:
                rep.err(f"the commit that set **Approved:** ({sha[:8]}) has no valid test-cases.md")
    return tcs


def check_test_cases_handoff(rep: Report, ch: Change, round_text: str) -> None:
    """verify-coder: test-cases.md unchanged since approval, and every TC covered with a real test file:line."""
    tickets = ticket_list(ch) or []
    raw = ch.read("test-cases.md")
    tcs = check_test_cases(rep, ch, tickets, require=True)
    if not raw:
        return
    sha = approval_commit(ch)
    if sha:
        before = subprocess.run(["git", "show", f"{sha}:{ch.rel}/test-cases.md"], cwd=ROOT,
                                capture_output=True, text=True)
        if before.returncode == 0 and before.stdout.strip() != raw.strip():
            rep.err(f"test-cases.md changed after approval ({sha[:8]}); the coder must never edit test-cases.md")
    table = section(round_text, "Test case coverage")
    if table is None:
        rep.err("missing section '### Test case coverage'")
        return
    for tc in tcs:
        rows = [ln for ln in table.splitlines() if mentions(ln, tc.id)]
        if not rows:
            rep.err(f"section 'Test case coverage' is missing {tc.id}")
        elif tc.mode == "auto":
            joined = " ".join(rows)
            if not any(is_test_file(p) for p, _ in anchors(joined)) and not NOT_DONE.search(joined):
                rep.err(f"'Test case coverage' {tc.id} (auto): cite the test file:line that proves it")


def check_tickets_handoff(rep: Report, ch: Change, round_text: str, round_no: int) -> None:
    """verify-coder: every ticket done, criteria ticked, own commit, text unchanged since approval."""
    tickets = ticket_list(ch)
    if tickets is None:
        rep.err(f"missing {ch.rel}/tickets/: the designer splits every change into tickets before approval")
        return
    check_ticket_design(rep, ch, tickets)
    commits = ticket_commits(tickets)
    for t in tickets:
        left = [c for ok, c in t.criteria if not ok]
        if t.status != "done" or left:
            explained = [ln for ln in round_text.splitlines() if mentions(ln, t.id) and NOT_DONE.search(ln)]
            if not explained:
                what = f"status {t.status or '?'}" if t.status != "done" else f"{len(left)} criteria not ticked"
                rep.err(f"{t.id} is not finished ({what}). Finish and tick it, or write '{t.id} → not done because …'")
        if t.status == "done" and not commits[t.id]:
            rep.err(f"{t.id} has no commit naming '{t.id}' in its subject. One commit per ticket: '<name> {t.id}: …'")
    if round_no == 1:
        table = section(round_text, "Ticket coverage") or ""
        for t in tickets:
            if not mentions(table, t.id):
                rep.err(f"section 'Ticket coverage' is missing {t.id}")
    sha = approval_commit(ch)
    if not sha:
        rep.err("no commit on this branch sets **Approved:** in proposal.md: the change was never approved")
        return
    for t in tickets:
        rel = f"{ch.rel}/tickets/{t.path.name}"
        before = subprocess.run(["git", "show", f"{sha}:{rel}"], cwd=ROOT, capture_output=True, text=True)
        if before.returncode != 0:
            rep.warn(f"{t.id} did not exist at approval ({sha[:8]}): added afterwards, check it")
        elif strip_progress(before.stdout) != strip_progress(t.text):
            rep.warn(f"{t.id} text changed after approval ({sha[:8]}); the coder may only change Status and ticks")


# ------------------------------------------------------------- evidence


@dataclass
class CheckResult:
    name: str
    cmd: str
    status: str  # PASS | FAIL | NOT_RUN
    exit: int | None
    seconds: float
    output: str


@dataclass
class Evidence:
    path: Path
    header: dict[str, str] = field(default_factory=dict)
    checks: dict[str, CheckResult] = field(default_factory=dict)
    hash_ok: bool = False

    @property
    def where(self) -> tuple[str, str]:
        return self.header.get("host", ""), self.header.get("toplevel", "")


def write_signed(path: Path, body: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
    path.write_text(body + f"body-sha256: {digest}\n", encoding="utf-8")


def read_signed(path: Path) -> tuple[str, bool]:
    text = path.read_text(encoding="utf-8")
    m = re.search(r"^body-sha256: ([0-9a-f]{64})\n?\Z", text, flags=re.MULTILINE)
    if not m:
        return text, False
    body = text[: m.start()]
    return body, hashlib.sha256(body.encode("utf-8")).hexdigest() == m.group(1)


def parse_evidence(path: Path) -> Evidence | None:
    if not path.exists():
        return None
    body, ok = read_signed(path)
    ev = Evidence(path, hash_ok=ok)
    head, *blocks = re.split(r"^== check: ", body, flags=re.MULTILINE)
    for line in head.splitlines():
        if ": " in line and not line.startswith("#"):
            k, v = line.split(": ", 1)
            ev.header[k.strip()] = v.strip()
    for block in blocks:
        name, _, rest = block.partition("\n")
        meta = dict(re.findall(r"^(cmd|status|exit|seconds): (.*)$", rest, flags=re.MULTILINE))
        out = rest.split("--- output", 1)[1] if "--- output" in rest else ""
        ev.checks[name.strip()] = CheckResult(
            name.strip(),
            meta.get("cmd", ""),
            meta.get("status", "?"),
            int(meta["exit"]) if meta.get("exit", "").lstrip("-").isdigit() else None,
            float(meta.get("seconds", "0") or 0),
            out,
        )
    return ev


# ---------------------------------------------------------- components


@dataclass
class Plan:
    name: str
    cmd: str | None
    missing: str | None = None  # why it cannot run


def component_plans(files: list[str], ch: Change) -> list[Plan]:
    touched: dict[str, list[str]] = {}
    unowned: list[str] = []
    for f in files:
        comp = CFG.component_for(f)
        if comp:
            touched.setdefault(comp.name, []).append(f)
        else:
            unowned.append(f)
    plans: list[Plan] = []
    for comp in CFG.components:
        if comp.name not in touched:
            continue
        missing = None
        for tool in comp.tools:
            if not shutil.which(tool):
                missing = f"command '{tool}' not in PATH"
                break
        if not missing:
            for rel in comp.requires:
                if not (ROOT / rel).exists():
                    missing = f"missing {rel}" + (f" (run: {comp.setup})" if comp.setup else "")
                    break
        cmd = comp.check
        if cmd and "{files}" in cmd:
            present = [f for f in touched[comp.name] if (ROOT / f).exists()]
            arg = wfconfig.files_arg(comp, present)
            cmd = cmd.replace("{files}", arg) if arg else None
            if not cmd and not missing:
                missing = "no touched file matches this check; verify by hand"
        elif not cmd and not missing:
            missing = "no check command in workflow.toml; verify by hand"
        plans.append(Plan(comp.name, cmd, missing))
    if unowned:
        code = [f for f in unowned if not f.startswith(("openspec/", "docs/")) and not f.endswith(".md")]
        if code:
            plans.append(Plan("unowned-files", None, "files in no workflow.toml component: " + ", ".join(code[:8])))
    if CFG.openspec_validate:
        plans.append(Plan("openspec-validate", f"openspec validate {ch.name} --strict --no-interactive",
                          None if shutil.which("openspec") else "command 'openspec' not in PATH"))
    for name, cmd in acceptance_checks(ch):
        plans.append(Plan(f"accept:{name}", cmd))
    return plans


def acceptance_checks(ch: Change) -> list[tuple[str, str]]:
    """checks.txt: one 'name: command' per line, written by the designer. Lines starting with # are comments."""
    out = []
    for raw in ch.read("checks.txt").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        m = re.fullmatch(r"([a-z0-9][a-z0-9-]*)\s*:\s*(.+)", line)
        if not m:
            die(f"checks.txt: line is not 'name: command': {raw}")
        out.append((m.group(1), m.group(2)))
    return out


def run_shell(cmd: str) -> tuple[int, str]:
    try:
        proc = subprocess.run(["bash", "-c", cmd], cwd=ROOT, capture_output=True, text=True,
                              timeout=CFG.check_timeout, env={**os.environ, "CI": "1", "NO_COLOR": "1"})
        return proc.returncode, strip_ansi(proc.stdout + proc.stderr)
    except subprocess.TimeoutExpired as e:
        out = (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
        return 124, f"{out}\nTIMEOUT after {CFG.check_timeout}s"


def run_plan(plan: Plan) -> CheckResult:
    if plan.missing or not plan.cmd:
        return CheckResult(plan.name, plan.cmd or "-", "NOT_RUN", None, 0.0, plan.missing or "")
    t0 = time.monotonic()
    code, out = run_shell(plan.cmd)
    return CheckResult(plan.name, plan.cmd, "PASS" if code == 0 else "FAIL", code, time.monotonic() - t0, out)


def default_round(ch: Change, role: str) -> int:
    if role == "coder":
        return len(split_rounds(ch.read("review.md"))) + 1
    rounds = split_rounds(ch.read("verification.md"))
    if not rounds:
        die("verification.md has no Round yet: the coder has not handed in")
    return max(rounds)


# ------------------------------------------------------------- commands


def cmd_info(args: argparse.Namespace) -> int:
    here = CFG.role_here()
    print(f"project      {CFG.name}  (kit {wfconfig.KIT_VERSION}, {CFG.path.relative_to(ROOT)})")
    try:
        diff_base = CFG.base_ref()
    except wfconfig.ConfigError as e:
        diff_base = f"not found yet: {e}"
    print(f"base branch  {CFG.base} on remote {CFG.remote}  (change branches start here; diffs use {diff_base})")
    if CFG.merge_into != CFG.base:
        print(f"merge branch {CFG.merge_into}  (gets approved specs and finished changes; {CFG.base} only through pull requests)"
              + ("" if CFG.merge_ref() else "  NOT FOUND: create it and push it"))
    print(f"owner        {CFG.owner}  (confirms analysis, approves specs, allows merges)")
    print(f"ai-memory    workspace '{CFG.workspace}', project '{CFG.project}', status page {CFG.status_page}")
    for role in wfconfig.ROLES:
        a = CFG.agent(role)
        mark = "  ← this checkout" if here == role else ""
        print(f"{role:<12} {a.tool:<24} agent '{a.agent}'" + (f", folder {a.folder}" if a.folder else "") + mark)
    if not here:
        print(f"this checkout ({ROOT.name}) matches no agent folder in workflow.toml")
    print(f"review       light up to risk {CFG.light_max_risk}, strict from {CFG.strict_min_risk}")
    b_errs = baseline_standards_errors(read_repo_file("openspec/standards.md"))
    b_note = f"S1–S{BASELINE_STANDARD_COUNT} (openspec/standards.md)" if not b_errs else b_errs[0]
    ps_rules, ps_errs, ps_conf = parse_project_standards(read_repo_file("openspec/project-standards.md"))
    if not ps_errs and ps_conf:
        ps_note = f"PS1–{ps_rules[-1][0]} confirmed {ps_conf} (openspec/project-standards.md)"
    else:
        ps_note = "openspec/project-standards.md NOT CONFIRMED (run openspec-setup-standards)"
    print(f"standards    {b_note}; {ps_note}")
    for c in CFG.components:
        print(f"component    {c.name:<12} {', '.join(c.paths):<20} {c.check or '(no check: by hand)'}")
    return 0


def cmd_standards(args: argparse.Namespace) -> int:
    rep = Report("standards")
    rules = check_project_standards(rep, require=True)
    if not rep.errors:
        _, _, conf = parse_project_standards(read_repo_file("openspec/project-standards.md"))
        print(f"baseline     S1–S{BASELINE_STANDARD_COUNT} (openspec/standards.md)")
        print(f"project      PS1–{rules[-1][0]} ({len(rules)} rules), confirmed {conf} (openspec/project-standards.md)")
    return rep.finish()


def cmd_checks(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    require_role_folder(args.role)
    require_change_branch(ch)
    dirty = dirty_outside_change(ch)
    if dirty:
        print("gate: uncommitted changes outside the change folder. Commit the code first, so the")
        print("      evidence belongs to the commit under review:")
        for d in dirty[:20]:
            print("   ", d)
        return 1
    sync_errs = remote_sync_errors(require_remote=True, require_pushed=(args.role == "reviewer"))
    if sync_errs:
        for e in sync_errs:
            print(f"gate: {e}", file=sys.stderr)
        return 1
    round_no = args.round or default_round(ch, args.role)
    head = git("rev-parse", "HEAD").strip()
    files = change_files(ch)
    plans = component_plans(files, ch)
    started = now()
    results = []
    for p in plans:
        print(f"→ {p.name}: {p.cmd or '-'}", flush=True)
        r = run_plan(p)
        print(f"  {r.status} (exit {r.exit}, {r.seconds:.1f}s){' — ' + r.output if r.status == 'NOT_RUN' else ''}",
              flush=True)
        results.append(r)
    lines = [
        "# gate evidence: checks run by openspec/scripts/gate.py. Do not edit this file.",
        f"gate-version: {GATE_VERSION}",
        f"role: {args.role}",
        f"change: {ch.name}",
        f"round: {round_no}",
        f"commit: {head}",
        f"branch: {current_branch()}",
        f"host: {wfconfig.hostname()}",
        f"toplevel: {ROOT}",
        f"started: {started}",
        f"finished: {now()}",
        f"files-changed: {len(files)}",
        "summary: " + ", ".join(f"{r.name}={r.status}" for r in results),
    ]
    lines += [f"file: {f}" for f in files]
    for r in results:
        out_lines = r.output.rstrip().splitlines()
        tail = out_lines[-OUTPUT_TAIL:]
        lines += [
            f"== check: {r.name}",
            f"cmd: {r.cmd}",
            f"status: {r.status}",
            f"exit: {'' if r.exit is None else r.exit}",
            f"seconds: {r.seconds:.1f}",
            f"--- output (last {len(tail)} of {len(out_lines)} lines)",
            *tail,
        ]
    path = ch.evidence(round_no, args.role)
    write_signed(path, "\n".join(lines) + "\n")
    leftover = dirty_outside_change(ch)
    print(f"\nWrote {path.relative_to(ROOT)} (commit {head[:8]}, round {round_no}).")
    if leftover:
        print("WARNING: the checks modified tracked files (look into it):")
        for d in leftover[:20]:
            print("   ", d)
    bad = [r for r in results if r.status != "PASS"]
    for r in bad:
        print(f"✗ {r.name}: {r.status}")
    return 1 if bad else 0


MUTATION_KIND = {"coder": ("coder-mutations", "C"), "reviewer": ("mutations", "M")}


def cmd_mutate(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    role = args.role
    require_role_folder(role)
    require_change_branch(ch)
    sync_errs = remote_sync_errors(require_remote=True, require_pushed=(role == "reviewer"))
    if sync_errs:
        for e in sync_errs:
            print(f"gate: {e}", file=sys.stderr)
        return 1
    round_no = args.round or default_round(ch, role)
    target = (ROOT / args.file).resolve()
    if not target.is_file() or ROOT.resolve() not in target.parents:
        die(f"no file {args.file} in the repository")
    rel = str(target.relative_to(ROOT.resolve()))
    if git("status", "--porcelain", "--", rel).strip():
        die(f"{rel} has uncommitted changes; mutate runs on committed code only")
    if rel not in change_files(ch) or not is_code_file(ch, rel):
        die(f"{rel} is not product code this change modified: break the change's own code, not tests or other files")
    original = target.read_bytes()
    text = original.decode("utf-8")
    count = text.count(args.old)
    if count != 1:
        die(f"--old must occur exactly once in {rel} (found {count})")
    if args.old == args.new:
        die("--new must differ from --old")
    added = [a.strip() for a in diff_lines(f"{base_ref()}...HEAD").get(rel, ([], []))[0] if a.strip()]
    olds = [o.strip() for o in args.old.splitlines() if o.strip()]
    if not any(o in a or a in o for o in olds for a in added):
        die(f"--old is not in a line this change added or modified in {rel}: break the new code")
    code, out = run_shell(args.cmd)
    if code != 0:
        die(f"the test command fails on the unbroken code (exit {code}), so it cannot prove anything. Use a "
            f"command that passes now:\n" + "\n".join(out.rstrip().splitlines()[-10:]))
    t0 = time.monotonic()
    try:
        target.write_text(text.replace(args.old, args.new, 1), encoding="utf-8")
        code, out = run_shell(args.cmd)
    finally:
        target.write_bytes(original)
    if git("status", "--porcelain", "--", rel).strip():
        die(f"could NOT restore {rel}: check by hand with git diff")
    secs = time.monotonic() - t0
    verdict = "KILLED" if code != 0 else "SURVIVED"
    kind, prefix = MUTATION_KIND[role]
    path = ch.evidence(round_no, kind)
    if path.exists():
        body, ok = read_signed(path)
        if not ok:
            die(f"{path.relative_to(ROOT)} was edited by hand (body-sha256 mismatch)")
    else:
        body = (f"# gate mutations: run by openspec/scripts/gate.py. Do not edit this file.\n"
                f"gate-version: {GATE_VERSION}\nchange: {ch.name}\nround: {round_no}\n")
    k = len(re.findall(r"^== mutation ", body, flags=re.MULTILINE)) + 1
    mid = f"{prefix}{round_no}.{k}"
    tail = out.rstrip().splitlines()[-30:]
    body += "\n".join([
        f"== mutation {mid}",
        f"commit: {git('rev-parse', 'HEAD').strip()}",
        f"host: {wfconfig.hostname()}",
        f"toplevel: {ROOT}",
        f"file: {rel}",
        f"old: {args.old!r}",
        f"new: {args.new!r}",
        f"cmd: {args.cmd}",
        "baseline: 0",
        f"exit: {code}",
        f"seconds: {secs:.1f}",
        f"verdict: {verdict}",
        "--- output (tail)",
        *tail,
    ]) + "\n"
    write_signed(path, body)
    print(f"{mid}: {verdict} (exit {code}). Restored {rel}. Recorded in {path.relative_to(ROOT)}.")
    if verdict == "SURVIVED":
        print("The tests stayed green with broken code: no test checks this behaviour.")
        if role == "coder":
            print("Add the missing test, commit, run gate checks and mutate again, or explain in verification.md")
            print(f"why {mid} is 'equivalent' (it changes nothing a user could notice).")
        else:
            print(f"Record a [Blocking] item, or explain why {mid} is 'equivalent' in review.md.")
    return 0


def parse_mutations(path: Path) -> tuple[list[dict[str, str]], bool]:
    if not path.exists():
        return [], True
    body, ok = read_signed(path)
    items = []
    for block in re.split(r"^== mutation ", body, flags=re.MULTILINE)[1:]:
        mid, _, rest = block.partition("\n")
        meta = dict(re.findall(r"^(commit|host|toplevel|file|old|cmd|exit|verdict): (.*)$", rest, flags=re.MULTILINE))
        meta["id"] = mid.strip()
        items.append(meta)
    return items, ok


# ------------------------------------------------------------- rigour
# Rules that make a careless hand-off or review fail the gate: references must point at real
# code, coverage must name real tests, tests may not quietly disappear, and text may not be
# copied from the other role or from an earlier round.

ANCHOR_RE = re.compile(r"(?<![\w/.:-])((?:[\w.-]+/)*[\w-][\w.-]*\.[A-Za-z]\w*):(\d+)\b")
RESULT_RE = re.compile(r"\b(confirmed|refuted)\b", re.I)
_LINES_AT: dict[tuple[str, str], int | None] = {}


def anchors(text: str) -> list[tuple[str, int]]:
    """`path/file.ext:line` references in a text."""
    return [(m.group(1), int(m.group(2))) for m in ANCHOR_RE.finditer(text)]


def lines_at(sha: str, path: str) -> int | None:
    key = (sha, path)
    if key not in _LINES_AT:
        p = subprocess.run(["git", "show", f"{sha}:{path}"], cwd=ROOT, capture_output=True, text=True, errors="replace")
        _LINES_AT[key] = len(p.stdout.splitlines()) if p.returncode == 0 else None
    return _LINES_AT[key]


def check_anchors(rep: Report, text: str, sha: str, where: str) -> None:
    """Every file:line must exist at the commit the round is about: no invented references."""
    bad = []
    for path, line in dict.fromkeys(anchors(text)):
        n = lines_at(sha, path)
        if n is None:
            if "/" in path:
                bad.append(f"{path}:{line} (no such file at {sha[:8]})")
        elif not 1 <= line <= n:
            bad.append(f"{path}:{line} (the file has {n} lines)")
    if bad:
        rep.err(f"{where} cites code that does not exist: {'; '.join(bad[:5])}. Cite real file:line")


def is_test_file(f: str) -> bool:
    return any_match(CFG.test_file_patterns, f)


def is_code_file(ch: Change, f: str) -> bool:
    """Product code: not a test, a doc, a config or data file, generated output or the workflow."""
    return not (f.startswith(ch.rel + "/") or f.startswith("openspec/") or f.startswith("docs/")
                or re.search(r"\.(md|txt|json|ya?ml|toml|css|lock|xml|plist|arb)$", f)
                or any_match(CFG.not_read_patterns, f) or is_test_file(f))


def check_coverage_anchors(rep: Report, ch: Change, table: str, title: str) -> None:
    """Each scenario line names the test that proves it: a test file:line, or 'manual:' steps."""
    for cap, name in scenarios(ch):
        rows = [ln for ln in table.splitlines() if contains_norm(ln, name)]
        if rows and not any(any(is_test_file(p) for p, _ in anchors(ln)) or re.search(r"\bmanual:", ln, re.I)
                            for ln in rows):
            rep.err(f"'{title}': scenario '{name}' names no test file:line that proves it "
                    f"(or 'manual: <steps>' when no automated test can)")


def diff_lines(rev_range: str) -> dict[str, tuple[list[str], list[str]]]:
    """{file: (added lines, removed lines)} of a diff."""
    out: dict[str, tuple[list[str], list[str]]] = {}
    cur, old, header = "", "", False
    for line in git("diff", "-U0", "--no-color", rev_range).splitlines():
        if line.startswith("diff --git "):
            header = True
            continue
        if header:
            if line.startswith("--- "):
                old = line[6:] if line.startswith("--- a/") else ""
            elif line.startswith("+++ "):
                cur = line[6:] if line.startswith("+++ b/") else old
                out.setdefault(cur, ([], []))
            elif line.startswith("@@"):
                header = False
            continue
        if line.startswith("+"):
            out[cur][0].append(line[1:])
        elif line.startswith("-"):
            out[cur][1].append(line[1:])
    return out


def count_matching(lines: list[str], patterns: list[str]) -> int:
    return sum(1 for ln in lines if any_match(patterns, ln))


def check_test_integrity(rep: Report, ch: Change, report_text: str) -> None:
    """Tests may not shrink without a written reason, and new tests must assert something."""
    for f, (added, removed) in diff_lines(f"{base_ref()}...HEAD").items():
        if f.startswith(ch.rel + "/") or not is_test_file(f):
            continue
        ad, rd = count_matching(added, CFG.test_decl_patterns), count_matching(removed, CFG.test_decl_patterns)
        aa, ra = count_matching(added, CFG.assert_patterns), count_matching(removed, CFG.assert_patterns)
        explained = re.search(re.escape(f) + r"`?\s*:\s*removed because\s+\S", report_text, re.I)
        if (rd > ad or ra > aa) and not explained:
            rep.err(f"{f} loses tests: {rd} test cases and {ra} assertion lines removed, {ad} and {aa} added. "
                    f"Put them back, or write '{f}: removed because …' under 'Self-review'")
        if ad and not aa:
            rep.err(f"{f}: {ad} new test case(s) but no new assertion line. A test must check a result")


def check_ticket_tests(rep: Report, ch: Change, tickets: list[Ticket], report_text: str) -> None:
    """A ticket whose commits change product code must change a test too, or say why not."""
    commits = ticket_commits(tickets)
    for t in tickets:
        if t.prefactor or not commits[t.id]:
            continue
        files: set[str] = set()
        for sha in commits[t.id]:
            files.update(f for f in git("diff-tree", "--no-commit-id", "--name-only", "-r", sha).splitlines() if f)
        code = sorted(f for f in files if is_code_file(ch, f))
        if code and not any(is_test_file(f) for f in files):
            said = [ln for ln in report_text.splitlines() if mentions(ln, t.id) and re.search(r"\bno test because\b", ln, re.I)]
            if not said:
                rep.err(f"{t.id} changes code ({', '.join(code[:3])}) but its commits change no test file. "
                        f"Add the test to the ticket's work, or write '{t.id}: no test because …' under 'Ticket coverage'")


def signature_lines(text: str) -> set[str]:
    """Substantial lines, normalised, for spotting text copied from elsewhere."""
    out = set()
    for ln in text.splitlines():
        s = norm(re.sub(r"[|]", " ", re.sub(r"^[\s>|*-]*(\d+\.)?\s*", "", ln)))
        if len(s) >= 40:
            out.add(s)
    return out


def check_not_copied(rep: Report, mine: str, other: str, what: str, source: str) -> None:
    same = signature_lines(mine) & signature_lines(other)
    if same:
        sample = "; ".join(f"'{s[:60]}…'" for s in sorted(same)[:2])
        rep.err(f"{what} repeats {source} word for word ({len(same)} line(s), e.g. {sample}). "
                f"Write what you checked yourself, this round")


def sections_text(round_text: str, titles: tuple[str, ...]) -> str:
    return "\n".join(section(round_text, t) or "" for t in titles)


def check_branch_origin(rep: Report) -> None:
    """A change branch is its own first-parent line on top of the base branch: it may merge the base
    branch in (to settle a release conflict), never the merge branch or another change."""
    base = base_ref()
    own = set(git("rev-list", "--first-parent", f"{base}..HEAD").split())
    foreign = [c for c in git("rev-list", f"{base}..HEAD").split() if c not in own]
    if foreign:
        rep.err(f"this branch takes in {len(foreign)} commit(s) from another branch that are not in {CFG.base} "
                f"(a merge of {CFG.merge_into} or of another change?). Change branches start from {CFG.base} and "
                f"may only merge {CFG.base} in; ask {CFG.owner} how to rebuild the branch")

# ----------------------------------------------------------------- verify


class Report:
    def __init__(self, title: str):
        self.title = title
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def err(self, msg: str) -> None:
        self.errors.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)

    def finish(self, quiet: bool = False) -> int:
        if not quiet:
            print(f"== {self.title}")
            for w in dict.fromkeys(self.warnings):
                print(f"! {w}")
            for e in self.errors:
                print(f"✗ {e}")
            print("GATE PASS" if not self.errors else f"GATE FAIL ({len(self.errors)} errors)")
        return 0 if not self.errors else 1


def check_evidence(rep: Report, ch: Change, ev: Evidence | None, role: str, round_no: int, label: str) -> None:
    if ev is None:
        rep.err(f"missing {label}: run `python3 openspec/scripts/gate.py checks {ch.name} --role {role}`")
        return
    if not ev.hash_ok:
        rep.err(f"{ev.path.relative_to(ROOT)} was edited by hand (body-sha256 mismatch). Run gate checks again")
    for k, want in (("role", role), ("change", ch.name), ("round", str(round_no))):
        if ev.header.get(k) != want:
            rep.err(f"{ev.path.relative_to(ROOT)}: {k} = {ev.header.get(k)!r}, expected {want!r}")
    sha = ev.header.get("commit", "")
    if not resolve(sha):
        rep.err(f"{label}: commit {sha[:12]} is not in this repository (not pulled?)")
        return
    moved = code_changed_since(ch, sha)
    if moved:
        rep.err(f"{label} ran on {sha[:8]}, but code changed afterwards ({', '.join(moved[:5])}). Run gate checks again")


def hygiene(rep: Report, ch: Change) -> None:
    check_branch_origin(rep)
    files = change_files(ch)
    for f in files:
        if any_match(CFG.secret_patterns, f):
            rep.err(f"sensitive file in the diff: {f}")
        p = ROOT / f
        if p.is_file() and p.stat().st_size > 1_000_000:
            rep.warn(f"file larger than 1 MB in the diff: {f}")
    added = git("diff", "-U0", f"{base_ref()}...HEAD", "--", ".", f":(exclude){ch.rel}")
    cur = ""
    for line in added.splitlines():
        if line.startswith("+++ b/"):
            cur = line[6:]
            continue
        if not line.startswith("+") or line.startswith("+++"):
            continue
        code = line[1:]
        is_test = any_match(CFG.test_file_patterns, cur)
        if is_test and any_match(CFG.skip_patterns, code):
            rep.err(f"test disabled or focused in {cur}: {code.strip()[:100]}")
        if not is_test and any_match(CFG.debug_patterns, code):
            rep.warn(f"debug line in {cur}: {code.strip()[:100]}")
    code_files = [f for f in files if not re.search(r"\.(md|txt|json|ya?ml|toml|css|lock)$", f)
                  and not f.startswith("docs/") and not any_match(CFG.not_read_patterns, f)]
    tests = [f for f in files if any_match(CFG.test_file_patterns, f)]
    if code_files and not tests:
        rep.warn("the diff changes code but adds or changes no test file")
    edited = git("log", "--format=%h %s", f"{base_ref()}..HEAD", "--",
                 f"{ch.rel}/checks.txt", f"{ch.rel}/specs", f"{ch.rel}/proposal.md", f"{ch.rel}/design.md",
                 f"{ch.rel}/analysis.md", f"{ch.rel}/test-cases.md").splitlines()
    coder_edits = [c for c in edited if re.search(r"\b(T\d{2}|round \d+ (ready|code))\b", c)]
    if coder_edits:
        rep.warn("spec/design/analysis/test-cases/checks.txt changed in a coder commit, check it: "
                 + "; ".join(coder_edits))


def verify_coder(ch: Change, round_no: int) -> Report:
    rep = Report(f"verify-coder {ch.name} round {round_no}")
    rounds = split_rounds(ch.read("verification.md"))
    text = rounds.get(round_no)
    if text is None:
        rep.err(f"verification.md has no '## Round {round_no}'")
        return rep
    if FILL in text:
        rep.err(f"verification.md round {round_no} still has {FILL} placeholders")
    if "READY_FOR_REVIEW" not in (field_value(text, "Status") or ""):
        rep.err("**Status:** must be READY_FOR_REVIEW")
    ev = parse_evidence(ch.evidence(round_no, "coder"))
    check_evidence(rep, ch, ev, "coder", round_no, "the coder's check evidence")
    claimed = first_sha(field_value(text, "Commit"))
    if not claimed:
        rep.err("missing **Commit:** <sha> (the commit gate checks ran on)")
    elif ev and not ev.header.get("commit", "").startswith(claimed):
        rep.err(f"**Commit:** {claimed} differs from the commit in the evidence ({ev.header.get('commit', '')[:8]})")
    if ev:
        cant = section(text, "Could not run") or ""
        for r in ev.checks.values():
            if r.status == "FAIL" and not mentions(cant, r.name):
                rep.err(f"check {r.name} FAILED. Make it pass, or explain under 'Could not run' why it cannot be fixed")
            if r.status == "NOT_RUN" and not mentions(cant, r.name):
                rep.err(f"check {r.name} could not run ({r.output.strip()[:80]}). Explain it under 'Could not run' "
                        f"with the manual steps for {CFG.owner}")
    table = section(text, "Spec coverage") or ""
    for cap, name in scenarios(ch):
        if not contains_norm(table, name):
            rep.err(f"section 'Spec coverage' is missing scenario '{name}' ({cap})")
    check_standards_handoff(rep, ch)
    check_tickets_handoff(rep, ch, text, round_no)
    check_test_cases_handoff(rep, ch, text)
    for tid in unchecked_tasks(ch):
        if tid.startswith("R"):
            declined = [ln for ln in text.splitlines() if mentions(ln, tid) and WONT_FIX.search(ln)]
            if not declined:
                rep.err(f"review task {tid} is not ticked [x]. Fix and tick it, or write '{tid} → won't fix because …'")
        elif not mentions(text, tid):
            rep.err(f"task {tid} is not ticked [x] and round {round_no} does not explain it")
    if round_no > 1:
        answer = section(text, f"Response to review round {round_no - 1}") or ""
        if not answer:
            rep.err(f"missing section '### Response to review round {round_no - 1}'")
        for tid in review_task_ids(ch, round_no - 1):
            if not mentions(answer, tid):
                rep.err(f"section 'Response to review round {round_no - 1}' does not answer {tid}")
    coder_rigour(rep, ch, round_no, text, ev)
    hygiene(rep, ch)
    return rep


def coder_rigour(rep: Report, ch: Change, round_no: int, text: str, ev: Evidence | None) -> None:
    """What makes a self-review real: references, named tests, kept tests, own mutations."""
    sha = (ev.header.get("commit") if ev else "") or git("rev-parse", "HEAD").strip()
    report_all = ch.read("verification.md")
    check_anchors(rep, text, sha, f"verification.md round {round_no}")
    check_coverage_anchors(rep, ch, section(text, "Spec coverage") or "", "Spec coverage")
    tickets = ticket_list(ch) or []
    if round_no == 1:
        cov = section(text, "Ticket coverage") or ""
        for t in tickets:
            line = " ".join(ln for ln in cov.splitlines() if mentions(ln, t.id))
            if line and not anchors(line) and not NOT_DONE.search(line):
                rep.err(f"'Ticket coverage' {t.id}: name the test or code file:line that proves each criterion")
    check_ticket_tests(rep, ch, tickets, report_all)
    check_test_integrity(rep, ch, report_all)
    review = section(text, "Self-review") or ""
    if not anchors(review):
        rep.err("'Self-review' cites no file:line. Name the places you checked and the risky spots the reviewer "
                "should look at")
    for k in range(1, round_no):
        earlier = split_rounds(report_all).get(k, "")
        check_not_copied(rep, review, section(earlier, "Self-review") or "", "'Self-review'",
                         f"verification.md round {k}")
    lvl = risk(ch)
    need_m = review_needs(lvl)[1]
    muts, mok = parse_mutations(ch.evidence(round_no, "coder-mutations"))
    if not mok:
        rep.err("the coder's mutation evidence was edited by hand (body-sha256 mismatch)")
    valid = [m for m in muts if ev and m.get("commit") == ev.header.get("commit")]
    if len(valid) < need_m:
        rep.err(f"needs at least {need_m} `gate.py mutate {ch.name} --role coder` run(s) on the commit the checks "
                f"ran on (risk {lvl}/10), has {len(valid)}: break your own code to prove your tests")
    msec = section(text, "Mutation testing") or ""
    for m in valid:
        if not mentions(msec, m["id"]):
            rep.err(f"section 'Mutation testing' does not mention {m['id']}")
        if m.get("verdict") == "SURVIVED" and not any(
                mentions(ln, m["id"]) and "equivalent" in ln.lower() for ln in text.splitlines()):
            rep.err(f"{m['id']} SURVIVED: a test is missing. Add it, commit, run checks and mutate again "
                    f"(or explain why the mutation is 'equivalent')")


def verify_review(ch: Change, round_no: int) -> Report:
    rep = Report(f"verify-review {ch.name} round {round_no}")
    text = split_rounds(ch.read("review.md")).get(round_no)
    if text is None:
        rep.err(f"review.md has no '## Round {round_no}'")
        return rep
    if FILL in text:
        rep.err(f"review.md round {round_no} still has {FILL} placeholders")
    status_line = field_value(text, "Status") or ""
    status = "APPROVED" if "APPROVED" in status_line else "CHANGES_REQUESTED" if "CHANGES_REQUESTED" in status_line else ""
    if not status:
        rep.err("**Status:** must be APPROVED or CHANGES_REQUESTED")
    lvl = risk(ch)
    need, need_m, need_chars = review_needs(lvl)
    check_project_standards(rep, ch, require=True)

    coder_rep = verify_coder(ch, round_no)
    if coder_rep.errors and status == "APPROVED":
        rep.err("verify-coder still fails, so the change cannot be APPROVED: " + "; ".join(coder_rep.errors[:5]))

    ev_r = parse_evidence(ch.evidence(round_no, "reviewer"))
    ev_c = parse_evidence(ch.evidence(round_no, "coder"))
    check_evidence(rep, ch, ev_r, "reviewer", round_no, "the reviewer's check evidence")
    reviewed = first_sha(field_value(text, "Reviewed commit"))
    if not reviewed:
        rep.err("missing **Reviewed commit:** <sha>")
    elif ev_r and not ev_r.header.get("commit", "").startswith(reviewed):
        rep.err(f"**Reviewed commit:** {reviewed} differs from the commit the reviewer ran the checks on")
    if ev_r and ev_c and ev_r.where == ev_c.where:
        rep.err("the reviewer ran the checks in the coder's checkout. Run them in the reviewer's own checkout")
    must_fix = section(text, "Must fix") or ""
    if ev_r:
        for r in ev_r.checks.values():
            c = ev_c.checks.get(r.name) if ev_c else None
            if r.status == "FAIL":
                if status == "APPROVED":
                    rep.err(f"check {r.name} FAILED when the reviewer re-ran it: cannot be APPROVED")
                if not mentions(must_fix, r.name):
                    rep.err(f"check {r.name} FAILED but section 'Must fix' does not mention it")
            if r.status == "NOT_RUN" and not mentions(text, r.name):
                rep.err(f"check {r.name} could not run for the reviewer; give the reason in review.md")
            if c and c.status != r.status and not mentions(must_fix, r.name):
                rep.err(f"{r.name}: the coder reported {c.status}, the reviewer got {r.status}. Record a [Blocking] item")
            if ev_c and not c and not mentions(must_fix, r.name):
                rep.err(f"the coder never ran check {r.name}. Record a [Blocking] item")

    for title in ("Independent findings", "Compared with verification.md"):
        body = section(text, title)
        if body is None or not re.search(r"^\s*(?:-|\d+\.)\s+\S", body, flags=re.MULTILINE):
            rep.err(f"missing section '### {title}' (at least one point)")
    table = section(text, "Spec coverage") or ""
    for cap, name in scenarios(ch):
        if not contains_norm(table, name):
            rep.err(f"section 'Spec coverage' is missing scenario '{name}' ({cap})")
    tcs, _ = parse_test_cases(ch.read("test-cases.md"))
    if tcs:
        tc_sec = section(text, "Test case coverage")
        if tc_sec is None:
            rep.err("missing section '### Test case coverage'")
        else:
            for tc in tcs:
                rows = [ln for ln in tc_sec.splitlines() if mentions(ln, tc.id)]
                if not rows:
                    rep.err(f"section 'Test case coverage' is missing {tc.id}")
                elif tc.mode == "auto":
                    joined = " ".join(rows)
                    if FILL in joined or not re.search(r"\b(pass|fail)\b", joined, re.I):
                        rep.err(f"section 'Test case coverage' line {tc.id} must conclude 'pass' or 'fail'")
                    elif re.search(r"\bfail\b", joined, re.I) and not mentions(must_fix, tc.id):
                        rep.err(f"{tc.id} fails in 'Test case coverage' but section 'Must fix' does not mention {tc.id}")
                    elif not any(is_test_file(p) for p, _ in anchors(joined)):
                        rep.err(f"'Test case coverage' {tc.id} (auto): cite the test file:line you checked")
    tickets = ticket_list(ch) or []
    if round_no == 1 and tickets:
        tsec = section(text, "Ticket coverage") or ""
        for t in tickets:
            line = next((ln for ln in tsec.splitlines() if mentions(ln, t.id)), "")
            if not line:
                rep.err(f"section 'Ticket coverage' is missing {t.id}")
            elif FILL in line or not re.search(r"\b(pass|fail)\b", line.lower()):
                rep.err(f"section 'Ticket coverage' line {t.id} must conclude 'pass' or 'fail'")
            elif re.search(r"\bfail\b", line.lower()) and not mentions(must_fix, t.id):
                rep.err(f"{t.id} fails but section 'Must fix' does not mention {t.id}")
            elif not anchors(line):
                rep.err(f"'Ticket coverage' {t.id}: name the code and test file:line you checked for its criteria")
    read = section(text, "Files read") or ""
    notes: dict[str, str] = {}
    for f in change_files(ch):
        if any_match(CFG.not_read_patterns, f):
            continue
        line = next((ln for ln in read.splitlines() if f in ln), None)
        if line is None:
            rep.err(f"section 'Files read' is missing {f}")
            continue
        note = line.split(f, 1)[1].strip(" `*—–-:|\t")
        if len(note) < 20:
            rep.err(f"'Files read' {f}: say what you checked in it (at least 20 characters)")
        notes[f] = norm(note)
    if len(notes) >= 3 and len(set(notes.values())) == 1:
        rep.err("'Files read' gives the same note for every file: say what you checked in each")
    checklist = section(text, "Checklist") or ""
    for label in CHECKLIST:
        m = re.search(rf"^\s*- \*\*{label}:\*\*\s*(.*)$", checklist, flags=re.MULTILINE)
        if not m or len(m.group(1).strip()) < need_chars:
            rep.err(f"Checklist item {label}: needs at least {need_chars} characters on what was checked and how")
    attempts = section(text, "Attempts to disprove") or ""
    items = re.findall(r"^\s*(?:-|\d+\.)\s+(\S.*)$", attempts, flags=re.MULTILINE)
    good = [i for i in items if (anchors(i) or re.search(r"`[^`]{3,}`", i)) and RESULT_RE.search(i)]
    if len(good) < need:
        rep.err(f"section 'Attempts to disprove' needs at least {need} hypotheses (risk {lvl}/10), each with the "
                f"file:line or `command` used to test it and the result 'confirmed' or 'refuted'; has {len(good)}")
    confirmed = [i for i in good if re.search(r"\bconfirmed\b", i, re.I)]
    if confirmed and not re.search(r"\[(Blocking|Should fix|Nit)\]", must_fix):
        rep.err("a hypothesis is 'confirmed' (the code is wrong there) but 'Must fix' lists nothing")
    lesson_sec = section(text, "Lessons") or ""
    for lid, _ in lessons():
        if not mentions(lesson_sec, lid):
            rep.err(f"section 'Lessons' does not check {lid} (openspec/lessons.md)")
    muts, mok = parse_mutations(ch.evidence(round_no, "mutations"))
    if not mok:
        rep.err("mutation evidence was edited by hand (body-sha256 mismatch)")
    valid = [m for m in muts if ev_r and m.get("commit") == ev_r.header.get("commit")]
    coder_muts, _ = parse_mutations(ch.evidence(round_no, "coder-mutations"))
    coder_spots = {(m.get("file"), m.get("old")) for m in coder_muts}
    for m in [m for m in valid if (m.get("file"), m.get("old")) in coder_spots]:
        rep.warn(f"{m['id']} breaks the same spot as the coder's own mutation, so it does not count: pick another one")
        valid.remove(m)
    if len(valid) < need_m:
        rep.err(f"needs at least {need_m} `gate.py mutate` runs on the reviewed commit (risk {lvl}/10), has {len(valid)}")
    code_files = [f for f in change_files(ch) if is_code_file(ch, f)]
    if need_m >= 2 and len(code_files) >= 2 and len({m.get("file") for m in valid}) < 2:
        rep.err(f"risk {lvl}/10: the mutations must break at least 2 different files of the change")
    mut_sec = section(text, "Mutation testing") or ""
    for m in valid:
        if not mentions(mut_sec, m["id"]) and not mentions(must_fix, m["id"]):
            rep.err(f"section 'Mutation testing' does not mention {m['id']}")
        if m.get("verdict") == "SURVIVED":
            ok_lines = [ln for ln in text.splitlines() if mentions(ln, m["id"]) and "equivalent" in ln.lower()]
            if not mentions(must_fix, m["id"]) and not ok_lines:
                rep.err(f"{m['id']} SURVIVED (no test caught it): list it under 'Must fix' or explain why it is 'equivalent'")
    if round_no > 1:
        recheck = section(text, f"Re-check of round {round_no - 1}") or ""
        if not recheck:
            rep.err(f"missing section '### Re-check of round {round_no - 1}'")
        for tid in review_task_ids(ch, round_no - 1):
            if not mentions(recheck, tid):
                rep.err(f"section 'Re-check of round {round_no - 1}' does not check {tid}")
    if reviewed and resolve(reviewed):
        check_anchors(rep, text, resolve(reviewed) or "", f"review.md round {round_no}")
    check_coverage_anchors(rep, ch, table, "Spec coverage")
    if not anchors(section(text, "Independent findings") or ""):
        rep.err("'Independent findings' cites no file:line: say what you found where, before reading verification.md")
    mine = sections_text(text, ("Independent findings", "Compared with verification.md", "Spec coverage",
                                "Ticket coverage", "Checklist", "Attempts to disprove"))
    coder_text = split_rounds(ch.read("verification.md")).get(round_no, "")
    check_not_copied(rep, mine, coder_text, f"review.md round {round_no}", f"verification.md round {round_no}")
    own = ("Independent findings", "Checklist", "Attempts to disprove")
    for k in range(1, round_no):
        earlier = split_rounds(ch.read("review.md")).get(k, "")
        check_not_copied(rep, sections_text(text, own), sections_text(earlier, own),
                         f"review.md round {round_no}", f"review.md round {k}")
    blocking = len(re.findall(r"\[Blocking\]", must_fix))
    should = len(re.findall(r"\[Should fix\]", must_fix))
    if status == "APPROVED" and blocking:
        rep.err(f"APPROVED with {blocking} [Blocking] items left")
    if status == "CHANGES_REQUESTED":
        if not blocking:
            rep.err("CHANGES_REQUESTED without any [Blocking] item")
        ids = review_task_ids(ch, round_no)
        if len(ids) < blocking + should + 1:
            rep.err(f"tasks.md section '## Review round {round_no}' needs {blocking + should + 1} tasks "
                    f"(one per Blocking / Should fix item, plus one to re-run the checks), has {len(ids)}")
    hygiene(rep, ch)
    return rep


def verify_archive(ch: Change) -> Report:
    rep = Report(f"verify-archive {ch.name}")
    rounds = split_rounds(ch.read("review.md"))
    if not rounds:
        rep.err("review.md has no round")
        return rep
    last = max(rounds)
    if "APPROVED" not in (field_value(rounds[last], "Status") or ""):
        rep.err(f"review.md round {last} is not APPROVED")
    inner = verify_review(ch, last)
    rep.errors += [f"review round {last}: {e}" for e in inner.errors]
    reviewed = first_sha(field_value(rounds[last], "Reviewed commit"))
    if reviewed and resolve(reviewed):
        moved = code_changed_since(ch, reviewed)
        if moved:
            rep.err(f"code changed after the reviewed commit {reviewed}: {', '.join(moved[:5])}")
    return rep


def verify_spec(ch: Change, branch: str | None = None) -> Report:
    """Step 3: an approved change whose branch holds only its spec may be merged into the merge branch
    early, so that branch lists every approved change. Code arrives later, in step 9."""
    rep = Report(f"verify-spec {ch.name}")
    tickets = ticket_list(ch)
    if tickets is None:
        rep.err(f"missing {ch.rel}/tickets/ (openspec-to-tickets)")
    else:
        check_ticket_design(rep, ch, tickets)
    check_project_standards(rep, ch, require=True)
    check_analysis(rep, ch)
    check_test_cases(rep, ch, tickets or [], require=True)
    if not approval_date(ch):
        rep.err(f"proposal.md has no **Approved:** YYYY-MM-DD: {CFG.owner} has not approved the change")
    outside = [f for f in diff_files(f"{base_ref()}...HEAD")
               if not f.startswith(ch.rel + "/") and f != "openspec/project-standards.md"]
    if outside:
        rep.err(f"the branch already changes files outside {ch.rel}/ ({', '.join(outside[:5])}): only a spec-only "
                f"branch is merged into {CFG.merge_into} early; the code goes in at step 9 (reviewer-merge-change)")
    for e in remote_sync_errors(require_remote=True, require_pushed=True, require_clean=True, branch=branch):
        rep.err(e)
    if CFG.merge_into == CFG.base:
        rep.err("workflow.toml has no separate merge_branch: nothing to merge the spec into")
    elif not CFG.merge_ref():
        rep.err(f"branch {CFG.merge_into} does not exist yet")
    check_branch_origin(rep)
    return rep


def cmd_verify_spec(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    br = find_change_branch(ch.name)
    return verify_spec(ch, branch=br).finish()


def resolve_round(ch: Change, args: argparse.Namespace, role: str) -> int:
    if args.round:
        return args.round
    if role == "coder":
        rounds = split_rounds(ch.read("verification.md"))
        return max(rounds) if rounds else default_round(ch, "coder")
    rounds = split_rounds(ch.read("review.md"))
    return max(rounds) if rounds else default_round(ch, "reviewer")


def check_done_tickets_pushed(rep: Report, ch: Change, branch: str | None = None) -> None:
    """Every finished ticket (Status: done) must have its commits pushed to <remote>/<branch>."""
    br = branch or active_change_branch(ch.name)
    if not br:
        return
    done = [t for t in (ticket_list(ch) or []) if t.status == "done"]
    if not done:
        return
    fetch_remote()
    upstream = f"{CFG.remote}/{br}"
    if not resolve(upstream):
        return
    commits = ticket_commits(done)
    for t in done:
        unpushed = [sha for sha in commits[t.id] if not is_ancestor(sha, upstream)]
        if unpushed:
            rep.err(f"{t.id} is marked done, but commit {unpushed[0]} is not pushed to {upstream}: "
                    f"push after every ticket (`git push {CFG.remote} {br}`)")


def cmd_sync(args: argparse.Namespace) -> int:
    br = find_change_branch(args.change)
    rep = Report(f"sync {args.change}")
    for e in remote_sync_errors(require_remote=True, require_pushed=True, require_clean=True, branch=br):
        rep.err(e)
    check_branch_origin(rep)
    if not rep.errors:
        sha = (resolve("HEAD") or "")[:8]
        if current_branch() == br:
            git("switch", "--quiet", "--detach")
            print(f"released {br} (detached HEAD at {sha})")
        else:
            print(f"{br} already released (detached HEAD at {sha})")
        holders = worktree_holders(br)
        if holders:
            rep.err(f"{br} is still checked out in worktree {', '.join(holders)}: "
                    f"run `git switch --detach` there so others can switch and pull")
    return rep.finish()


def cmd_verify_coder(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    require_change_branch(ch)
    rep = verify_coder(ch, resolve_round(ch, args, "coder"))
    for e in remote_sync_errors(require_remote=True, require_pushed=True):
        rep.err(e)
    check_done_tickets_pushed(rep, ch)
    return rep.finish()


def cmd_verify_review(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    require_change_branch(ch)
    rep = verify_review(ch, resolve_round(ch, args, "reviewer"))
    for e in remote_sync_errors(require_remote=True, require_pushed=True):
        rep.err(e)
    return rep.finish()


def cmd_verify_archive(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    require_change_branch(ch)
    rep = verify_archive(ch)
    for e in remote_sync_errors(require_remote=True, require_pushed=True, require_clean=True):
        rep.err(e)
    return rep.finish()


def cmd_tickets(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    tickets = ticket_list(ch)
    if tickets is None:
        die(f"{ch.rel} has no tickets/ folder yet (openspec-to-tickets skill)")
    rep = Report(f"tickets {ch.name}")
    check_ticket_design(rep, ch, tickets)
    check_project_standards(rep, ch)
    check_analysis(rep, ch)
    tcs = check_test_cases(rep, ch, tickets)
    br = active_change_branch(ch.name)
    if br:
        any_done = any(t.status == "done" for t in tickets)
        for e in remote_sync_errors(require_remote=any_done, require_pushed=False, branch=br):
            rep.err(e)
        check_done_tickets_pushed(rep, ch, branch=br)
    if tcs:
        auto_n = sum(1 for tc in tcs if tc.mode == "auto")
        print(f"test cases: {auto_n} auto, {len(tcs) - auto_n} manual")
    print(f"{'Ticket':<6} {'Status':<7} {'Criteria':<9} {'Blocked by':<12} Title")
    for t in tickets:
        print(f"{t.id:<6} {t.status or '?':<7} {f'{t.criteria_done}/{len(t.criteria)}':<9} "
              f"{', '.join(t.blocked_by) or '—':<12} {t.title}")
    nxt = ticket_frontier(tickets)
    doing = [t.id for t in tickets if t.status == "doing"]
    if doing:
        print(f"in progress: {', '.join(doing)}")
    elif nxt:
        nxt_tcs = [tc.id for tc in tcs if nxt[0].id in tc.tickets]
        tc_note = f" [test cases: {', '.join(nxt_tcs)}]" if nxt_tcs else ""
        print(f"next: {nxt[0].id} ({nxt[0].path.name}){tc_note}")
    elif all(t.status == "done" for t in tickets):
        print("all tickets done")
    else:
        print("no ticket can start: the remaining ones are blocked by tickets that are not done")
    return rep.finish()


# --------------------------------------------------------------- skeleton


def evidence_table(ev: Evidence | None) -> list[str]:
    out = ["| Component | Command | Result (from evidence) |", "|---|---|---|"]
    if not ev:
        out.append(f"| {FILL} | `gate.py checks` not run yet | |")
        return out
    for r in ev.checks.values():
        summary = ""
        for line in reversed(r.output.strip().splitlines()):
            if re.search(r"pass|fail|ok|error|test result|tests?\b", line, re.I):
                summary = line.strip()[:120]
                break
        out.append(f"| {r.name} | `{r.cmd[:80]}` | {r.status} {('— ' + summary) if summary else ''} |")
    return out


def cmd_skeleton(args: argparse.Namespace) -> int:
    ch = load_change(args.change)
    role = args.role
    round_no = args.round or default_round(ch, role)
    today = _dt.date.today().isoformat()
    ev = parse_evidence(ch.evidence(round_no, role))
    sha = ev.header.get("commit", "")[:8] if ev else FILL
    scen = scenarios(ch)
    tickets = ticket_list(ch) or []
    tcs, _ = parse_test_cases(ch.read("test-cases.md"))
    lines: list[str] = [f"## Round {round_no} — {today}", ""]
    if role == "coder":
        lines += [
            "**Status:** READY_FOR_REVIEW",
            f"**Commit:** {sha}",
            f"**Evidence:** `{ch.evidence(round_no, 'coder').relative_to(ROOT)}`",
            "",
            "### Checks",
            *evidence_table(ev),
            "",
            "### Could not run",
        ]
        bad = [r for r in ev.checks.values() if r.status != "PASS"] if ev else []
        lines += [f"- {r.name} ({r.status}): {FILL} reason and manual steps for {CFG.owner}" for r in bad] or ["- None."]
        lines += ["", "### Spec coverage", "| Scenario | Code (file:line) | Test (test file:line) or manual: steps |",
                  "|---|---|---|"]
        lines += [f"| {name} ({cap}) | {FILL} | {FILL} |" for cap, name in scen]
        if tcs:
            lines += ["", "### Test case coverage", "| ID | Mode | Case | Test (test file:line) |", "|---|---|---|---|"]
            for tc in tcs:
                summary = f"{tc.given[:45]} → {tc.expect[:45]}".replace("|", "\\|")
                proof = FILL if tc.mode == "auto" else f"manual ({CFG.owner} on {CFG.merge_into})"
                meta = f"{', '.join(tc.tickets) + ', ' if tc.tickets else ''}{tc.category}"
                lines.append(f"| {tc.id} ({meta}) | {tc.mode} | {summary} | {proof} |")
        if tickets and round_no == 1:
            commits = ticket_commits(tickets)
            lines += ["", "### Ticket coverage", "| Ticket | Commit | Criterion → test file:line / proof |", "|---|---|---|"]
            lines += [f"| {t.id} {t.title} | {', '.join(commits[t.id]) or FILL} | {FILL} |" for t in tickets]
        lines += ["", "### Self-review",
                  f"- Fixed during self-review (file:line): {FILL}",
                  f"- Out-of-scope changes (if any) and why: {FILL}",
                  f"- Tests removed or weakened (if any): `<test file>: removed because …` or None: {FILL}",
                  f"- Risks / places the reviewer should look at closely (file:line): {FILL}"]
        lines += ["", "### Mutation testing"]
        cm, _ = parse_mutations(ch.evidence(round_no, "coder-mutations"))
        lines += [f"- {m['id']} {m.get('verdict', '?')}: `{m.get('file', '')}` — {FILL} which behaviour it tests"
                  for m in cm] or [f"- `gate.py mutate {ch.name} --role coder` not run yet — {FILL}"]
        if round_no > 1:
            lines += ["", f"### Response to review round {round_no - 1}"]
            lines += [f"- {tid} → {FILL}" for tid in review_task_ids(ch, round_no - 1)]
    else:
        lvl = risk(ch)
        need, need_m, _ = review_needs(lvl)
        lines += [
            f"**Status:** {FILL} APPROVED | CHANGES_REQUESTED",
            f"**Reviewed commit:** {sha}",
            f"**Risk:** {lvl}/10 — {review_level(lvl)} review: {need} hypotheses, {need_m} mutation(s)",
            f"**Evidence:** `{ch.evidence(round_no, 'reviewer').relative_to(ROOT)}`, "
            f"`{ch.evidence(round_no, 'mutations').relative_to(ROOT)}`",
            "",
            "### Independent findings (written before opening verification.md)",
            f"- `file:line` — {FILL} what you found there, and how",
            "",
            "### Checks re-run",
            *evidence_table(ev),
            "",
            "### Compared with verification.md",
            f"- {FILL} where the coder's report differs from the reviewer's results (if anywhere)",
            "",
            "### Must fix",
            f"1. **[Blocking]** `path/file:line` — {FILL}",
            f"   - Expected: {FILL}",
            f"   - How to verify: {FILL}",
            "",
            "### Spec coverage",
            "| Scenario | file:line | Test that proves it | Comment |",
            "|---|---|---|---|",
        ]
        lines += [f"| {name} ({cap}) | {FILL} | {FILL} | {FILL} |" for cap, name in scen]
        if tcs:
            lines += ["", "### Test case coverage", "| ID | Mode | Test checked (test file:line) | Verdict |",
                      "|---|---|---|---|"]
            for tc in tcs:
                if tc.mode == "auto":
                    lines.append(f"| {tc.id} ({tc.category}) | auto | {FILL} | {FILL} pass / fail |")
                else:
                    lines.append(f"| {tc.id} ({tc.category}) | manual | manual check by {CFG.owner} | manual |")
        if tickets and round_no == 1:
            commits = ticket_commits(tickets)
            lines += ["", "### Ticket coverage", "| Ticket | Commit | Each criterion: code + test | Verdict |",
                      "|---|---|---|---|"]
            lines += [f"| {t.id} {t.title} | {', '.join(commits[t.id]) or '—'} | {FILL} | {FILL} pass / fail |"
                      for t in tickets]
        lines += ["", "### Files read"]
        lines += [f"- {f} — {FILL} what you checked in this file" for f in change_files(ch)
                  if not any_match(CFG.not_read_patterns, f)]
        lines += ["", "### Checklist"]
        lines += [f"- **{label}:** {FILL}" for label in CHECKLIST]
        lines += ["", "### Attempts to disprove"]
        lines += [f"{i}. Hypothesis: {FILL} → checked by (file:line or `command`): {FILL} → result: {FILL} "
                  "confirmed | refuted" for i in range(1, need + 1)]
        lines += ["", "### Lessons"]
        lines += [f"- {lid}: {FILL}" for lid, _ in lessons()]
        lines += ["", "### Mutation testing"]
        muts, _ = parse_mutations(ch.evidence(round_no, "mutations"))
        lines += [f"- {m['id']} {m.get('verdict', '?')}: `{m.get('file', '')}` — {FILL} which behaviour this mutation tests"
                  for m in muts] or [f"- `gate.py mutate` not run yet — {FILL}"]
        if round_no > 1:
            lines += ["", f"### Re-check of round {round_no - 1}"]
            lines += [f"- {tid} → {FILL}" for tid in review_task_ids(ch, round_no - 1)]
        lines += ["", "### Notes", f"- {FILL}"]
    print("\n".join(lines))
    return 0


# ------------------------------------------------------------------- main


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="gate.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)

    s = sub.add_parser("info", help="print the project settings and the role of this checkout")
    s.set_defaults(func=cmd_info)

    s = sub.add_parser("standards", help="verify openspec/standards.md and confirmed openspec/project-standards.md")
    s.set_defaults(func=cmd_standards)

    s = sub.add_parser("sync", help="check the change branch is clean, pulled and pushed to the remote")
    s.add_argument("change")
    s.set_defaults(func=cmd_sync)

    s = sub.add_parser("checks", help="run the checks of the touched components, write evidence")
    s.add_argument("change")
    s.add_argument("--role", choices=ROLES, required=True)
    s.add_argument("--round", type=int)
    s.set_defaults(func=cmd_checks)

    s = sub.add_parser("mutate", help="break one spot, run a test, restore, record the result")
    s.add_argument("change")
    s.add_argument("--file", required=True, help="path from the repository root")
    s.add_argument("--old", required=True, help="original code, must occur exactly once")
    s.add_argument("--new", required=True, help="broken code")
    s.add_argument("--cmd", required=True, help="test command, run from the repository root; must pass unbroken")
    s.add_argument("--role", choices=ROLES, default="reviewer")
    s.add_argument("--round", type=int)
    s.set_defaults(func=cmd_mutate)

    s = sub.add_parser("tickets", help="check the change's tickets/ and print the next ticket")
    s.add_argument("change")
    s.set_defaults(func=cmd_tickets)

    s = sub.add_parser("skeleton", help="print a round frame for verification.md or review.md")
    s.add_argument("change")
    s.add_argument("--role", choices=ROLES, required=True)
    s.add_argument("--round", type=int)
    s.set_defaults(func=cmd_skeleton)

    for name, func in (("verify-coder", cmd_verify_coder), ("verify-review", cmd_verify_review)):
        s = sub.add_parser(name)
        s.add_argument("change")
        s.add_argument("--round", type=int)
        s.set_defaults(func=func)

    s = sub.add_parser("verify-spec", help="may this approved, spec-only change be merged into the merge branch now?")
    s.add_argument("change")
    s.set_defaults(func=cmd_verify_spec)

    s = sub.add_parser("verify-archive")
    s.add_argument("change")
    s.set_defaults(func=cmd_verify_archive)

    args = p.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
