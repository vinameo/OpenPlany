---
name: openspec-to-tickets
description: Designer (Claude Code) step that splits an OpenSpec change into tickets - small, focused pieces of work in openspec/changes/<name>/tickets/NN-<slug>.md, each with its blockers, the spec scenarios it covers and checkable acceptance criteria - and regroups tasks.md one group per ticket, so the coder builds and commits one ticket at a time with a small context and tests the whole change once at the end. Also records the owner's approval (**Approved:**) and pushes the branch. Run at the end of openspec-propose and openspec-update-change. Use when the user says "to tickets", "split into tickets", or when gate.py or board.py says a change has no tickets.
---

# Split a change into tickets

Adapted from Matt Pocock's `to-tickets` skill for OpenSpec. The goal is **not** that each ticket runs on its own. It is that the coder holds one small, precise piece of the requirements at a time, so it follows them closely instead of drifting across a whole change.

**Tickets are not tested one by one.** The build may stay red until the last ticket is done, and that is expected. The coder builds ticket after ticket (code plus the tests the ticket names) without running the full suite, then tests the whole change once in `coder-verify-change`, and only then ticks the acceptance criteria.

The files are the contract. `python3 openspec/scripts/gate.py tickets <name>` checks them, and `gate.py verify-coder` / `verify-review` refuse a hand-off that skips one. Run `python3 openspec/scripts/gate.py info` once to see the project's owner, base branch and component names.

## When

- At the end of **openspec-propose**, after `tasks.md` exists, before the technical analysis (step 2, **openspec-analyze-change**).
- At the end of **openspec-update-change**, whenever the revision touched specs, design or tasks.
- Before the owner approves. The owner approves the design, the ticket list **and `test-cases.md`** together, after confirming the analysis.

## 0. Setup

- `python3 openspec/scripts/gate.py info`: owner, base branch, merge branch, components.
- Make sure you are on `change/NNNN-<name>` (`git branch --show-current`; switch with `git switch change/NNNN-<name>` if needed). When starting standalone (not continuing mid-write from `openspec-propose` or `openspec-update-change` with uncommitted draft files), confirm `git status --short` is empty, run `git fetch origin`, and if `origin/change/NNNN-<name>` already exists run `git pull --ff-only origin change/NNNN-<name>` (cannot fast-forward → diverged: stop and tell the owner; never force, rebase or reset).

## 1. Gather context

Read `proposal.md`, every `specs/**/spec.md`, `design.md`, `tasks.md`, `checks.txt` (if any), `analysis.md` (if any), `test-cases.md` (if any), `openspec/standards.md` (`S1`–`S10`), `openspec/project-standards.md` (`PS1`…), `openspec/lessons.md`, and the existing `tickets/` when updating. List every `#### Scenario:` with its capability (the folder under `specs/`): each one must land in a ticket.

## 2. Look at the code (briefly)

Only enough to slice well: which components and layers each scenario touches, and whether a **prefactor** (a refactor that makes the change easy without changing behaviour) should come first. "Make the change easy, then make the easy change." Use the project's names for things, as the specs and code do.

## 3. Draft vertical slices

- **Cut by requirement, not by layer.** A ticket delivers one behaviour from the spec (its scenarios), across the layers that behaviour needs, with its tests. "API endpoint + app screen + tests for signing in with the right password" is a ticket. "All the API" or "all the tests" is not: a layer-wide ticket cannot be checked against a scenario. When the API and the app are large, a ticket per side of one behaviour is fine (server first, then mobile), as long as each names its scenarios.
- **Need not run alone.** A ticket may leave the build red until a later ticket lands. Do not split or reorder just to keep every step green.
- **Fits one fresh context.** If the coder would need to hold more than a few files and one idea, split it.
- **Literal for small changes.** For risk 1–4, name the screen, widget, route or endpoint in words and say which existing test file to copy the style from.
- **Prefactor first.** A ticket that only prepares (no scenario of its own) gets `**Type:** prefactor` and comes before the tickets that need it.
- **Every scenario in exactly the ticket that delivers it.** A scenario may appear in two tickets only when each delivers a distinct part (for example the server rule and the app's message); say which part in the acceptance criteria.
- **Blockers point backwards.** Number tickets 01, 02, … in dependency order; a ticket can only be blocked by a lower number.
- **Size.** A small change can be one ticket. Most are 2–6. More than 8 usually means the change should be split.
- **Wide refactor** (renames, moving a module): split by area (expand, migrate in batches, contract).
- **Acceptance criteria are checks, not wishes.** Each line says what proves it: a test that fails without the code, a command from `checks.txt`, a status code, a measurement. "Clean code" or "works well" are not criteria.
- **No file paths or code**, except a decision already fixed in `design.md` (a schema, a type, a route, a state machine): quote it and say it comes from design.md. Paths go stale; the coder finds them.

## 4. Show the owner the list and iterate

```
T01 <title> — blocked by: none — delivers: <observable behaviour> — scenarios: <name>, <name>
T02 …
```

Ask: is the granularity right, are the blockers right, should any merge or split? Iterate until the owner agrees. Do not write files before that, unless the owner asked you to go ahead.

## 5. Write the tickets

One file per ticket: `openspec/changes/<name>/tickets/NN-<slug>.md` (NN from 01, slug lowercase with hyphens):

```markdown
# T01: <Title: the behaviour a user sees>

**Status:** todo
**Blocked by:** none
**Components:** server, mobile

## What
<2–6 sentences: the slice end to end, the observable behaviour, where the ticket stops.>

## Scenarios
- <capability>: <scenario name exactly as in spec.md>

## Acceptance criteria
- [ ] <condition> — proven by <test / command / measurement>
- [ ] Checks of <component> pass

## Out of scope
- <work that belongs to T02, T03, or outside the change>
```

- `**Blocked by:**` is `none` or a list such as `T01, T02`.
- `**Components:**` uses the component names of `openspec/workflow.toml`; the gate rejects unknown names.
- A prepare-only ticket adds `**Type:** prefactor` under `**Components:**` and may leave `## Scenarios` empty.
- The coder sets `**Status:**` todo → doing → done while building, and ticks the criteria only after the whole change is tested. It may change nothing else; the gate warns when ticket text changed after approval.

## 6. Regroup tasks.md by ticket

`tasks.md` keeps the implementation steps; tickets say *what* and *how it is proven*. One task group per ticket, in ticket order, then the last group:

```markdown
## 1. T01 — <title>
- [ ] 1.1 (server) …
- [ ] 1.2 (mobile) …

## 2. T02 — <title>
- [ ] 2.1 (mobile) …

## 3. Testing & self-review
- [ ] 3.1 (server) Run `gate.py checks` and make the server checks pass
- [ ] 3.2 (mobile) Run `gate.py checks` and make the mobile checks pass
- [ ] 3.3 Self-review the diff against the delta specs
- [ ] 3.4 Write verification.md, push the branch and notify the reviewer
```

## 7. Check, commit, push

```bash
python3 openspec/scripts/gate.py tickets <name>    # must print GATE PASS
openspec validate <name> --strict
git add openspec/changes/<name>/ && git commit -m "<name>: tickets"
git push -u origin change/NNNN-<name>
python3 openspec/scripts/gate.py sync <name>       # must print GATE PASS (releases branch via git switch --detach)
```

Then go to step 2, the technical analysis (**openspec-analyze-change**). Do not ask for approval before `analysis.md` has `**Confirmed:**`.

**Recording the approval (step 3).** Before recording approval, `openspec/project-standards.md` must be confirmed (`python3 openspec/scripts/gate.py standards` prints `GATE PASS`; if it is still `DRAFT`, run **openspec-setup-standards** with the owner first). When the owner approves the design, the ticket list and `test-cases.md`: first pull the latest change branch (`git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>`; cannot fast-forward → stop and tell the owner), then add `**Approved:** YYYY-MM-DD` right after the `**Risk:**` line of `proposal.md`, commit it with `test-cases.md`, tickets and tasks (`<name>: approved`), push, and check the remote has it:

```bash
git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>
# add **Approved:** YYYY-MM-DD right after **Risk:** in proposal.md
python3 openspec/scripts/gate.py tickets <name>    # GATE PASS, including the step 2 checks
git add openspec/changes/<name>/ && git commit -m "<name>: approved"
git push origin change/NNNN-<name>
python3 openspec/scripts/gate.py sync <name>       # GATE PASS (clean, 0/0 with origin, detaches HEAD)
```

The commit that sets `**Approved:**` is the baseline the gate compares tickets against.

**Merge the approved spec into the merge branch** (`<merge>` from `gate.py info`, e.g. develop), so that branch lists every approved change (`openspec list` there) while the code is still being built. The approval is the owner's go-ahead for this merge; it carries only the change's folder, never code:

```bash
python3 openspec/scripts/gate.py verify-spec <name>      # GATE PASS: approved, analysis confirmed, tickets valid, spec only, pushed
git switch <merge> && git pull --ff-only origin <merge>
git merge --no-ff change/NNNN-<name> -m "Spec: change/NNNN-<name> (approved)"
git push origin <merge>
git switch --detach
```

Never merge `<merge>` back into the change branch. A conflict here means another change edits the same spec folder name: stop and tell the owner. If the owner re-approves later (updated tickets) and the branch still has no code, merge again the same way; once code exists, the merge branch gets the newer spec only in step 9.

Notify the coder with `memory_message_send` (workspace/project from `gate.py info`, `from_agent` the designer, `to_agent` the coder, `subject: "[openspec] <name>: READY_TO_BUILD"`, `nature: "measured"`, `evidence: "branch change/NNNN-<name> at <sha>"`, `body`: the change, branch, risk, ticket count, and "run openspec-apply-change").

## Updating tickets later

- Start by pulling the branch: `git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>` (cannot fast-forward → stop and tell the owner).
- Before the coder starts: rewrite freely (keeping `test-cases.md` Ticket and Scenario columns in step if `test-cases.md` already exists), then show the owner the new list, commit, push `change/NNNN-<name>`, and run `python3 openspec/scripts/gate.py sync <name>`.
- After the coder started: never renumber or delete a ticket that is `doing` or `done` (or an existing `TCxx` in `test-cases.md`). New scope → a new ticket and new `TCxx` rows at the end. A `done` ticket whose requirement changed → set it back to `todo`, update its `TCxx` rows if needed, and say why under `## What`. Then the owner re-approves: re-enter `change/NNNN-<name>` if detached (`git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>`), update the `**Approved:**` date, commit, push and run `python3 openspec/scripts/gate.py sync <name>`, so the gate's baseline moves with it and the branch is released again.
