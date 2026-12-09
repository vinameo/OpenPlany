#!/usr/bin/env python3
"""Status board of the OpenSpec changes: which step each change is at, and whose turn it is.

Read-only. Everything comes from git: the change/NNNN-<name> branches (local and on the
remote, since agents hand work over by pushing), `git worktree list`, and the files of the
change folder at the tip of each branch. Nobody updates it by hand.

    python3 openspec/scripts/board.py            # full board
    python3 openspec/scripts/board.py --fetch    # git fetch first, to see what others pushed
    python3 openspec/scripts/board.py --all      # also list finished changes
    python3 openspec/scripts/board.py --publish  # write the board (Markdown) to ai-memory,
        # page [memory] status_page of workflow.toml. The post-commit / post-checkout /
        # post-merge hooks call this (openspec/scripts/install-hooks.sh). Unchanged = not written.

Never runs git status in another agent's checkout (it would take their index lock).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wfconfig  # noqa: E402

try:
    CFG = wfconfig.load()
except wfconfig.ConfigError as e:
    sys.exit(f"board: {e}")

HOME = str(Path.home())
OWNER = CFG.owner
DESIGNER, CODER, REVIEWER = (CFG.agent(r).tool for r in wfconfig.ROLES)
PEOPLE = (OWNER, DESIGNER, CODER, REVIEWER)


def git(*args: str, check: bool = False) -> str:
    env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0"}
    p = subprocess.run(["git", *args], cwd=CFG.root, capture_output=True, text=True, env=env)
    if check and p.returncode != 0:
        sys.exit(f"board: git {' '.join(args)}: {p.stderr.strip()}")
    return p.stdout


def ok(*args: str) -> bool:
    return subprocess.run(["git", *args], cwd=CFG.root, capture_output=True).returncode == 0


def show(ref: str, path: str) -> str:
    return git("show", f"{ref}:{path}") if ref else ""


def short(path: str) -> str:
    return path.replace(HOME, "~", 1)


def ago(ts: int) -> str:
    s = max(0, int(time.time()) - ts)
    if s < 3600:
        return f"{s // 60} min ago"
    if s < 86400:
        return f"{s // 3600} h ago"
    return f"{s // 86400} days ago"


# ------------------------------------------------------------ markdown parse


def rounds(text: str) -> dict[int, str]:
    parts = re.split(r"^## Round (\d+)\b[^\n]*\n", text, flags=re.MULTILINE)
    return {int(parts[i]): parts[i + 1] for i in range(1, len(parts) - 1, 2)}


def field_of(text: str, label: str) -> str:
    m = re.search(rf"^\*\*{re.escape(label)}:\*\*\s*(.+)$", text, flags=re.MULTILINE)
    return m.group(1).strip() if m else ""


def status_of(text: str) -> str:
    m = re.search(r"(READY_FOR_REVIEW|CHANGES_REQUESTED|APPROVED)", field_of(text, "Status"))
    return m.group(1) if m else "?"


def risk_of(proposal: str) -> int:
    """1-10; 0 when there is no **Risk:** line yet (gate.py counts that as 10)."""
    m = re.search(r"^\*\*Risk:\*\*\s*`?(\d{1,2})\b", proposal, flags=re.MULTILINE | re.I)
    if not m:
        return 0
    v = int(m.group(1))
    return v if 1 <= v <= 10 else 10


def risk_label(score: int) -> str:
    return f"risk {score}/10" if score else "no risk score"


def task_progress(tasks: str) -> tuple[int, int]:
    """Planned tasks (1.1, 2.3 …), not review tasks RN.k."""
    done = len(re.findall(r"^\s*- \[[xX]\] \d+\.\d+\b", tasks, flags=re.MULTILINE))
    todo = len(re.findall(r"^\s*- \[ \] \d+\.\d+\b", tasks, flags=re.MULTILINE))
    return done, done + todo


def ticket_states(ref: str, base: str) -> list[tuple[str, str]] | None:
    """[(TNN, todo|doing|done)] from the change's tickets/; None when there is no tickets/."""
    names = [n for n in git("ls-tree", "--name-only", f"{ref}:{base}/tickets").split() if re.match(r"\d{2}-.+\.md$", n)]
    if not names:
        return None
    out = []
    for n in sorted(names):
        m = re.search(r"^\*\*Status:\*\*\s*`?(\w+)", show(ref, f"{base}/tickets/{n}"), flags=re.MULTILINE)
        out.append((f"T{n[:2]}", (m.group(1).lower() if m else "?")))
    return out


def ticket_summary(states: list[tuple[str, str]]) -> str:
    done = sum(1 for _, s in states if s == "done")
    doing = [t for t, s in states if s == "doing"]
    return f"ticket {done}/{len(states)}" + (f", working on {', '.join(doing)}" if doing else "")


def test_case_count(text: str) -> int:
    return len(re.findall(r"^\|\s*`?TC\d{2,}`?\s*\|", text, flags=re.MULTILINE))


def standards_confirmed_text(text: str) -> bool:
    clean = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    return bool(field_of(clean, "Confirmed")) and not re.search(r"^\*\*Status:\*\*\s*DRAFT\b", clean,
                                                                flags=re.MULTILINE | re.IGNORECASE)


def project_standards_confirmed(ref: str) -> bool:
    return standards_confirmed_text(show(ref, "openspec/project-standards.md"))


def analysis_step(analysis: str, has_tickets: bool, has_test_cases: bool) -> tuple[str, str, str] | None:
    """Step 2 (technical analysis + black-box test cases) before approval: (stage, who, what). None once done."""
    if field_of(analysis, "Confirmed"):
        if not has_test_cases:
            return ("analysis confirmed, test-cases.md missing (step 2)", DESIGNER,
                    f"write black-box test-cases.md (openspec-analyze-change), then ask {OWNER} to approve")
        return None
    if not analysis:
        if not has_tickets:
            return None  # still in step 1: tickets first
        return ("not analysed yet (step 2)", DESIGNER,
                "technical analysis (openspec-analyze-change): tech stack, system design, system thinking, "
                f"security; write analysis.md and test-cases.md, and ask {OWNER}")
    return (f"analysis written, waiting for {OWNER} to confirm (step 2)", OWNER,
            "read analysis.md, answer the questions, pick the options, confirm you understand and agree")


# ------------------------------------------------------------------- model


@dataclass
class Worktree:
    path: str
    sha: str
    branch: str  # "" when detached

    @property
    def role(self) -> str:
        name = Path(self.path).name
        for a in CFG.agents.values():
            if a.folder_name and a.folder_name == name:
                return a.tool
        return "temporary" if "/claude-" in self.path or "/tmp" in self.path else "other"


@dataclass
class Change:
    num: str
    name: str
    branch: str = ""
    ref: str = ""
    stage: str = ""
    detail: list[str] = field(default_factory=list)
    sync: str = ""
    next_who: str = ""
    next_what: str = ""
    risk: int = 0
    holder: str = ""
    updated: int = 0
    done: bool = False


def worktrees() -> list[Worktree]:
    out, cur = [], {}
    for line in git("worktree", "list", "--porcelain", check=True).splitlines() + [""]:
        if not line:
            if cur:
                out.append(Worktree(cur["worktree"], cur.get("HEAD", ""), cur.get("branch", "").removeprefix("refs/heads/")))
            cur = {}
            continue
        k, _, v = line.partition(" ")
        cur[k] = v
    return out


def archived_names(ref: str) -> set[str]:
    names = set()
    for line in git("ls-tree", "--name-only", f"{ref}:openspec/changes/archive").splitlines():
        m = re.match(r"\d{4}-\d{2}-\d{2}-(.+)$", line.strip())
        if m:
            names.add(m.group(1))
    return names


def drafts(wts: list[Worktree]) -> dict[str, Worktree]:
    """Change folders with a proposal.md on disk that are not committed in that checkout."""
    out: dict[str, Worktree] = {}
    for wt in wts:
        root = Path(wt.path) / "openspec" / "changes"
        if not root.is_dir() or not wt.sha:
            continue
        tracked = set(git("ls-tree", "--name-only", f"{wt.sha}:openspec/changes").split())
        for d in sorted(root.iterdir()):
            if d.is_dir() and d.name != "archive" and d.name not in tracked and (d / "proposal.md").is_file():
                out[d.name] = wt
    return out


def pick_ref(branch: str, local: bool, remote: bool) -> tuple[str, str]:
    """(ref to read, sync note) for a change branch that exists locally and/or on the remote."""
    rref = f"{CFG.remote}/{branch}"
    if local and not remote:
        return branch, "not pushed yet"
    if remote and not local:
        return rref, ""
    if git("rev-parse", branch).strip() == git("rev-parse", rref).strip():
        return branch, ""
    if ok("merge-base", "--is-ancestor", branch, rref):
        return rref, f"{CFG.remote} is ahead: pull before working"
    if ok("merge-base", "--is-ancestor", rref, branch):
        return branch, "local commits not pushed"
    return rref, f"DIVERGED from {CFG.remote}: stop and tell {OWNER}"


def classify(ch: Change, draft: Worktree | None, base_archive: set[str], merged: set[str]) -> None:
    base = f"openspec/changes/{ch.name}"
    ref = ch.ref
    proposal = show(ref, f"{base}/proposal.md")

    if ch.name in base_archive:
        ch.done, ch.stage = True, f"Done (in {CFG.base})"
        return
    if ch.name in merged:
        ch.stage = f"Merged into {CFG.merge_into}, not in {CFG.base} yet"
        ch.next_who, ch.next_what = OWNER, (f"test it on {CFG.merge_into} by hand, then ask for release-change "
                                            f"(pull request {ch.branch or 'change branch'} → {CFG.base})")
        return
    if ref and ch.name in archived_names(ref):
        ch.stage = f"Archived on the branch, not merged into {CFG.merge_into} yet"
        ch.next_who, ch.next_what = REVIEWER, f"merge into {CFG.merge_into} and push, with {OWNER}'s OK (reviewer-merge-change)"
        return
    if not proposal:
        if draft:
            d = Path(draft.path) / base
            text = (d / "proposal.md").read_text(encoding="utf-8")
            ch.risk = risk_of(text)
            ch.updated = int(max(f.stat().st_mtime for f in d.rglob("*") if f.is_file()))
            ch.stage = "Design draft, not committed"
            ch.detail.append(f"draft in {short(draft.path)}/{base}")
            analysis = (d / "analysis.md").read_text(encoding="utf-8") if (d / "analysis.md").is_file() else ""
            has_tcs = (d / "test-cases.md").is_file() and test_case_count((d / "test-cases.md").read_text(encoding="utf-8")) > 0
            step2 = analysis_step(analysis, (d / "tickets").is_dir(), has_tcs)
            if not (d / "tickets").is_dir():
                ch.next_who, ch.next_what = DESIGNER, "split into tickets (openspec-to-tickets), then analyse (step 2)"
            elif step2:
                ch.stage += f", {step2[0]}"
                ch.next_who, ch.next_what = step2[1], step2[2]
            else:
                ps_file = Path(draft.path) / "openspec" / "project-standards.md"
                ps_ok = ps_file.is_file() and standards_confirmed_text(ps_file.read_text(encoding="utf-8"))
                if not ps_ok:
                    ch.next_who, ch.next_what = DESIGNER, (f"confirm openspec/project-standards.md with {OWNER} "
                                                           "(openspec-setup-standards) before approval")
                else:
                    ch.next_who, ch.next_what = OWNER, "approve the design, tickets and test cases"
        else:
            ch.stage = "Branch without a design"
            ch.next_who, ch.next_what = DESIGNER, "write proposal/specs/design/tasks (openspec-propose)"
        return

    ch.risk = risk_of(proposal)
    approved = field_of(proposal, "Approved")
    tasks = show(ref, f"{base}/tasks.md")
    done, total = task_progress(tasks)
    tks = ticket_states(ref, base)
    started = done > 0 or any(s != "todo" for _, s in tks or [])
    ver = rounds(show(ref, f"{base}/verification.md"))
    rev = rounds(show(ref, f"{base}/review.md"))
    v, r = max(ver, default=0), max(rev, default=0)

    tc_n = test_case_count(show(ref, f"{base}/test-cases.md"))
    if tks is not None:
        ch.detail.append(f"{len(tks)} ticket{'s' if len(tks) != 1 else ''}")
    if tc_n:
        ch.detail.append(f"{tc_n} test case{'s' if tc_n != 1 else ''}")
    if v == 0:
        if not started and not approved:
            ch.stage = "Design committed, not approved"
            step2 = analysis_step(show(ref, f"{base}/analysis.md"), tks is not None, tc_n > 0)
            if tks is None:
                ch.next_who, ch.next_what = DESIGNER, "split into tickets (openspec-to-tickets), then analyse (step 2)"
            elif step2:
                ch.stage = f"Design committed, {step2[0]}"
                ch.next_who, ch.next_what = step2[1], step2[2]
            elif not project_standards_confirmed(ref):
                ch.stage = "Analysis and test cases ready, project-standards.md not confirmed yet"
                ch.next_who, ch.next_what = DESIGNER, (f"confirm openspec/project-standards.md with {OWNER} "
                                                       "(openspec-setup-standards) before approval")
            else:
                ch.stage = f"Analysis and test cases ready, waiting for {OWNER} to approve the spec (step 3)"
                ch.next_who, ch.next_what = OWNER, f"approve the design, tickets and test cases; {DESIGNER} records **Approved:**"
        elif not started and tks is None:
            ch.stage = f"Approved ({approved}) but no tickets"
            ch.next_who, ch.next_what = DESIGNER, f"split into tickets, {OWNER} approves the list again"
        elif not started:
            ch.stage = f"Approved ({approved}), coding not started"
            ch.next_who, ch.next_what = CODER, "build the change ticket by ticket (openspec-apply-change)"
        else:
            prog = f"{ticket_summary(tks)}; " if tks else ""
            ch.stage = f"Coding ({prog}{done}/{total} tasks)"
            ch.next_who, ch.next_what = CODER, "next ticket, then coder-verify-change"
        return

    if v > r:
        ch.stage = f"Round {v}: handed in, waiting for review"
        ch.next_who, ch.next_what = REVIEWER, f"review-change {ch.name} (round {v})"
        if r:
            ch.detail.append(f"review round {r}: {status_of(rev[r])}")
        return

    last = status_of(rev[r])
    if last == "CHANGES_REQUESTED":
        open_ids = re.findall(rf"^\s*- \[ \] (R{r}\.\d+)\b", tasks, flags=re.MULTILINE)
        ch.stage = f"Round {r}: changes requested"
        ch.detail.append(f"{len(open_ids)} R{r}.x items open" if open_ids else f"all R{r}.x ticked, round {r + 1} not handed in")
        ch.next_who, ch.next_what = CODER, "fix the review (coder-fix-review)"
        return
    if last != "APPROVED":
        ch.stage = f"Round {r}: review.md has no clear status"
        ch.next_who, ch.next_what = REVIEWER, "fix review.md"
        return
    ch.detail.append(f"APPROVED in round {r}")
    ch.stage = "APPROVED, waiting for the owner's go-ahead"
    ch.next_who, ch.next_what = OWNER, (f"answer {REVIEWER}: OK to archive and merge into {CFG.merge_into} "
                                        "(reviewer-merge-change)")


def build() -> tuple[list[Worktree], list[Change]]:
    wts = worktrees()
    holder = {wt.branch: wt for wt in wts if wt.branch}
    try:
        base = CFG.base_ref()
    except wfconfig.ConfigError as e:
        sys.exit(f"board: {e}")
    base_archive = archived_names(base)
    mref = CFG.merge_ref() if CFG.merge_into != CFG.base else None
    merged = archived_names(mref) - base_archive if mref else set()
    draft_map = drafts(wts)
    changes: dict[str, Change] = {}

    local = set(git("for-each-ref", "--format=%(refname:short)", "refs/heads/change/").split())
    rprefix = f"{CFG.remote}/"
    remote = {r.removeprefix(rprefix) for r in
              git("for-each-ref", "--format=%(refname:short)", f"refs/remotes/{CFG.remote}/change/").split()}
    for branch in sorted(local | remote):
        m = re.match(r"change/(\d{4})-(.+)$", branch)
        if not m:
            continue
        ref, sync = pick_ref(branch, branch in local, branch in remote)
        own = git("log", "-1", "--format=%ct", f"{base}..{ref}").strip()  # the branch's own commits only
        ch = Change(m.group(1), m.group(2), branch=branch, ref=ref, sync=sync, updated=int(own) if own else 0)
        wt = holder.get(branch)
        ch.holder = wt.role if wt else ""
        classify(ch, draft_map.get(ch.name), base_archive, merged)
        changes[ch.name] = ch

    for name, wt in draft_map.items():  # drafts without a branch
        if name not in changes:
            ch = Change("????", name)
            classify(ch, wt, base_archive, merged)
            changes[name] = ch
    for name in base_archive | merged:  # old changes whose branch is gone
        if name not in changes:
            changes[name] = Change("----", name, done=name in base_archive,
                                   stage="Done" if name in base_archive else f"Merged into {CFG.merge_into}")
    return wts, sorted(changes.values(), key=lambda c: (c.num, c.name))


def unpushed_base() -> str:
    if not ok("rev-parse", "--verify", "--quiet", f"{CFG.remote}/{CFG.base}"):
        return ""
    n = git("rev-list", "--count", f"{CFG.remote}/{CFG.base}..{CFG.base}").strip()
    return f"{CFG.base} has {n} commits not pushed to {CFG.remote}" if n and n != "0" else ""


def render(wts: list[Worktree], changes: list[Change], show_all: bool) -> str:
    out = [f"{CFG.name} — OpenSpec changes ({time.strftime('%Y-%m-%d %H:%M')})", ""]
    out.append("Checkouts on this machine")
    for wt in wts:
        what = f"holds {wt.branch}" if wt.branch else "detached (holds no branch)"
        out.append(f"  {wt.role:<24} {short(wt.path):<36} {what}")
    if unpushed_base():
        out.append(f"  ! {unpushed_base()}")
    if not project_standards_confirmed(CFG.base_ref()):
        out.append(f"  ! openspec/project-standards.md is not confirmed on {CFG.base} yet (openspec-setup-standards)")
    out.append("")

    active = [c for c in changes if not c.done]
    out.append("In progress" if active else "No change in progress.")
    for c in active:
        out.append(f"  {c.num} {c.name}  [{risk_label(c.risk)}]")
        out.append(f"       Step: {c.stage}")
        meta = list(c.detail)
        if c.branch:
            meta.append(f"branch held by {c.holder}" if c.holder else "branch free")
        if c.sync:
            meta.append(c.sync)
        if c.updated:
            meta.append(f"updated {ago(c.updated)}")
        if meta:
            out.append(f"       {' · '.join(meta)}")
        if c.next_who:
            out.append(f"       Next: {c.next_who} — {c.next_what}")
        out.append("")

    out.append("Whose turn")
    for who in PEOPLE:
        items = [f"{c.num} {c.name}" for c in active if c.next_who == who]
        out.append(f"  {who:<24} {', '.join(items) if items else '—'}")
    out.append("")

    finished = [c for c in changes if c.done]
    if show_all:
        out.append("Done")
        out += [f"  {c.num} {c.name}" for c in finished]
    elif finished:
        out.append(f"Done: {len(finished)} changes ({', '.join(c.num for c in finished)}). Names: --all")
    out.append("")
    out.append("Pending ai-memory messages are not shown; this board comes from git and is the source of truth.")
    return "\n".join(out)


def when(ts: int) -> str:
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ts)) if ts else ""


def md_cell(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("|", "\\|").replace("\n", " ")


def render_md(wts: list[Worktree], changes: list[Change]) -> str:
    """The ai-memory page. Absolute times, since the page is read after it is written."""
    active = [c for c in changes if not c.done]
    finished = [c for c in changes if c.done]
    out = [
        f"# {CFG.name} — OpenSpec changes",
        "",
        "Written by `openspec/scripts/board.py --publish` after every commit, checkout or merge in a "
        "checkout with the hooks installed. **Do not edit by hand**: the next write replaces it. "
        "Git is the source of truth; see the latest with `python3 openspec/scripts/board.py --fetch`.",
        "",
        "## Whose turn",
        "",
        "| Who | Changes waiting for them |",
        "|---|---|",
    ]
    for who in PEOPLE:
        items = [f"{c.num} {c.name}" for c in active if c.next_who == who]
        out.append(f"| **{md_cell(who)}** | {md_cell(', '.join(items)) if items else '—'} |")
    out += ["", "## In progress", ""]
    if active:
        out += ["| # | Change | Risk | Step | Next | Branch | Updated |", "|---|---|---|---|---|---|---|"]
        for c in active:
            where = c.holder or ("free" if c.branch else "no branch")
            if c.sync:
                where += f"; {c.sync}"
            nxt = f"**{c.next_who}**: {c.next_what}" if c.next_who else ""
            stage = c.stage + (f" ({'; '.join(c.detail)})" if c.detail else "")
            score = f"{c.risk}/10" if c.risk else "—"
            out.append(f"| {c.num} | `{c.name}` | {score} | {md_cell(stage)} | {md_cell(nxt)} | {md_cell(where)} | {when(c.updated)} |")
    else:
        out.append("No change in progress.")
    out += ["", "## Done", ""]
    out += [f"- {c.num} `{c.name}`" for c in finished] or ["None yet."]
    if unpushed_base():
        out += ["", f"`{unpushed_base()}`."]
    return "\n".join(out) + "\n"


def common_dir() -> Path:
    p = Path(git("rev-parse", "--git-common-dir", check=True).strip())
    return (p if p.is_absolute() else CFG.root / p).resolve()


def publish_once(md: str) -> int:
    state = common_dir() / "openspec-board.sha256"
    digest = hashlib.sha256(md.encode()).hexdigest()
    if state.exists() and state.read_text().strip() == digest:
        print("board: unchanged, skipped")
        return 0
    stamped = md + f"\n_Updated: {time.strftime('%Y-%m-%d %H:%M %Z')}_\n"
    args = {"path": CFG.status_page, "workspace": CFG.workspace, "project": CFG.project, "body": stamped,
            "tier": "working", "pinned": True, "tags": ["openspec", "status"]}
    p = subprocess.run(["ai-memory", "call", "memory_write_page", json.dumps(args, ensure_ascii=False)],
                       capture_output=True, text=True, timeout=60)
    if p.returncode != 0 or '"page_id"' not in p.stdout:
        print(f"board: ai-memory write failed: {(p.stderr or p.stdout).strip()[-400:]}", file=sys.stderr)
        return 1
    state.write_text(digest)
    print(f"board: wrote {CFG.status_page}")
    return 0


def publish() -> int:
    """One writer at a time. A hook that arrives while a write runs only marks 'pending';
    the process holding the lock rebuilds the board and writes once more."""
    lock, pending = common_dir() / "openspec-board.lock", common_dir() / "openspec-board.pending"
    try:
        lock.mkdir()
    except FileExistsError:
        if time.time() - lock.stat().st_mtime < 300:
            pending.touch()
            return 0
        lock.rmdir()  # stale lock, older than 5 minutes
        lock.mkdir()
    rc = 0
    try:
        while True:
            pending.unlink(missing_ok=True)
            rc = publish_once(render_md(*build()))
            if not pending.exists():
                return rc
    finally:
        lock.rmdir()


def main() -> int:
    ap = argparse.ArgumentParser(description=f"Status board of the OpenSpec changes of {CFG.name}.")
    ap.add_argument("--all", action="store_true", help="also list finished changes")
    ap.add_argument("--fetch", action="store_true", help=f"git fetch {CFG.remote} first")
    ap.add_argument("--md", action="store_true", help="print the Markdown (the ai-memory page)")
    ap.add_argument("--publish", action="store_true", help=f"write to ai-memory, page {CFG.status_page}")
    args = ap.parse_args()
    if args.fetch:
        subprocess.run(["git", "fetch", "--quiet", CFG.remote], cwd=CFG.root)
    if args.publish:
        return publish()
    data = build()
    print(render_md(*data) if args.md else render(*data, show_all=args.all))
    return 0


if __name__ == "__main__":
    sys.exit(main())
