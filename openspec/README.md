# OpenSpec workflow

> Installed by **openspec-workflow-kit**. Re-installing the kit overwrites this file, `standards.md`, `scripts/` and the kit's skills.
> Project facts (branches, owner, agents, components and their check commands) live in
> [`workflow.toml`](workflow.toml); OpenSpec rules in [`config.yaml`](config.yaml); project-specific standards in
> [`project-standards.md`](project-standards.md); review lessons in [`lessons.md`](lessons.md).
> Those four belong to the project and are never overwritten.
> `python3 openspec/scripts/gate.py info` prints what the scripts read from them.

The project uses [OpenSpec](https://openspec.dev/docs) to work **spec-driven**: people and agents agree in Markdown on *what* to build before any code is written. Three agents share the work, each with one job, and a gate script checks every hand-off against evidence instead of trusting claims.

---

## Layout

```text
openspec/
├── README.md              ← this file (kit)
├── standards.md           ← universal baseline engineering standards S1–S10 for every project (kit)
├── workflow.toml          ← project facts: branches, owner, agents, components + check commands (project)
├── config.yaml            ← OpenSpec context and per-artifact rules (project)
├── project-standards.md   ← stack & domain standards PS1… suggested by AI and confirmed by the owner (project)
├── lessons.md             ← numbered lessons L1, L2, … from reviews; every review checks each (project)
├── scripts/
│   ├── gate.py        ← the gate: runs checks, writes signed evidence, verifies each hand-off (kit)
│   ├── board.py       ← status board: which step each change is at, whose turn it is (kit)
│   ├── wfconfig.py    ← reads workflow.toml for gate.py and board.py (kit)
│   └── install-hooks.sh ← git hooks that publish the board to ai-memory (kit)
├── specs/             ← the agreed specs: how the system behaves NOW
│   └── <capability>/spec.md
└── changes/
    ├── <name>/
    │   ├── proposal.md    ← what and why; `**Risk:** N/10`; `**Approved:** YYYY-MM-DD` once approved
    │   ├── specs/         ← delta specs: ADDED / MODIFIED / REMOVED / RENAMED requirements
    │   ├── design.md      ← how (technical approach)
    │   ├── tickets/       ← NN-<slug>.md: one focused piece of the requirements each, with scenarios and criteria
    │   ├── tasks.md       ← checkbox tasks, one group per ticket, last group "Testing & self-review"
    │   ├── analysis.md    ← step 2: tech stack, system design, system thinking, security; `**Confirmed:**`
    │   ├── test-cases.md  ← step 2: black-box `TC01`… (`auto` / `manual`) written before any code exists
    │   ├── checks.txt     ← (optional) acceptance commands, one `name: command` per line; the gate runs them
    │   ├── verification.md← the coder's report, one round per hand-in
    │   ├── review.md      ← the reviewer's verdict, one round per review
    │   └── evidence/      ← gate logs (checks, mutations), signed; never edited by hand
    └── archive/           ← finished changes: YYYY-MM-DD-<name>/
```

- `specs/` is the source of truth for current behaviour. It changes only when a change is archived.
- A change is named in kebab-case, e.g. `add-password-reset`, and lives on branch `change/NNNN-<name>`.
- Split specs by part of the system: `specs/server/<capability>/spec.md`, `specs/mobile/<capability>/spec.md`.

---

## Roles

| Role | Agent | Does | Never does |
|---|---|---|---|
| **Owner** | a person (`owner` in workflow.toml) | Confirms `project-standards.md`, explores with the designer, answers the analysis questions, confirms the analysis, approves spec, tickets and `test-cases.md`, says go for the merge into the merge branch, runs the `manual` test cases there by hand, merges pull requests into the base branch on GitHub (releases, hotfixes) | — |
| **Designer** | Claude Code (`[agents.designer]`) | Suggests `project-standards.md` (`openspec-setup-standards`), explore, propose, specs, design, `checks.txt`, risk score, tickets, technical analysis and black-box `test-cases.md` (step 2), records the approval | Write feature code; merge |
| **Coder** | Antigravity on **Neon** (`[agents.coder]`) | Builds one ticket at a time following `standards.md` and `project-standards.md` (including automated tests for every `auto` `TCxx`), tests the whole change, self-reviews, writes `verification.md`, fixes review findings | Edit proposal, specs, design, analysis, test-cases.md, checks.txt, standards.md, project-standards.md; merge; push the base branch |
| **Reviewer** | Antigravity on **Carbon** (`[agents.reviewer]`) | The one code review per round: re-runs the checks, reviews the diff, breaks the code to prove the tests, writes `review.md`, adds fix tasks and lessons; after APPROVED, with the owner's go-ahead, archives the change and merges it into the merge branch | Write feature code; merge without the go-ahead; touch the base branch |

Agents talk through **ai-memory messages** (workspace and project in `workflow.toml [memory]`). A message is only a pointer: the repository is the source of truth, and when they disagree the repository wins. If ai-memory is down the workflow still works: open the next agent and run its skill with the change name.

### Checkouts

Each agent works in its own checkout (a separate clone, possibly on another machine, or a git worktree of one clone), named in `workflow.toml` (`folder`). The gate refuses a coder command in the reviewer's checkout and the other way round, and rejects a review whose checks ran in the coder's checkout.

Git ignores dependencies and secrets (`vendor/`, `.dart_tool/`, `.env`, …), so every checkout installs its own: `gate.py checks` reports a missing one as `NOT_RUN` with the `setup` command from `workflow.toml`. Never symlink another agent's dependencies.

### Branches

| Branch | `workflow.toml` | Who writes to it |
|---|---|---|
| **base** (e.g. `production`) | `base_branch` | Nobody directly: protected on GitHub, changed only by pull requests the owner merges. Change branches are **created from it**, and the gate diffs against it |
| **merge** (e.g. `develop`) | `merge_branch` | The designer in step 3, the approved **spec only** (`gate.py verify-spec`), so this branch lists every approved change; the reviewer in step 9, the finished change, with the owner's go-ahead |
| `change/NNNN-<name>` | — | The designer creates it from the base branch; then designer, coder and reviewer push their steps to it |
| `hotfix/<name>` | — | Outside the nine steps (below) |

**Where to see every change:** on the merge branch, `openspec list` (or the folder `openspec/changes/`) shows every approved change, because its spec is merged there at approval; the version there is the approved one, and the live progress is on its branch. `python3 openspec/scripts/board.py --fetch` shows every change from any branch, including drafts not approved yet, with its step and whose turn it is. A change the owner drops after approval: the designer removes its folder from the merge branch with the owner's OK (`<name>: dropped`).

Because every change starts from the base branch and never takes in the merge branch, each change carries only its own work: it can be tested on the merge branch together with the others, and released on its own. **Never merge the merge branch into a change branch**: the gate refuses a change branch that contains merge-branch commits missing from the base. A conflict when merging into the merge branch is resolved with the owner (see `reviewer-merge-change`).

#### Release and hotfix (outside the nine steps)

- **Release, one change at a time** (`release-change`): after testing a change on the merge branch by hand, the owner asks an agent to open a pull request **from that change's branch** into the base branch, and merges it on GitHub. Because the branch started from the base branch, only that change goes out; others stay on the merge branch until they are tested. No agent merges into or pushes the base branch.
- **Hotfix** (`hotfix`): an agent creates `hotfix/<name>` from the base branch, fixes with a test, runs the component checks, pushes, and opens two pull requests, into the base branch and into the merge branch, so the next release does not undo the fix. The owner merges both on GitHub.

---

## Risk scale

The designer scores every change 1–10 in `proposal.md` as `**Risk:** N/10 — <reason>`, right after the Why section; the owner approves the score with the design. The score sets how hard the review checks:

| Score | Examples | Test cases & review (gate minimums) |
|---|---|---|
| 1–4 | text, style, one screen's layout, small logic in one place with tests to follow | **light**: ≥ 1 `TCxx` covering every scenario & ticket; review: 2 hypotheses, 1 mutation, checklist lines ≥ 20 characters |
| 5–8 | logic across files or components, a new endpoint without permission changes; **from 7**: rate limits, migrations or data deletion, a public API contract or an app version old clients depend on, file writes outside the app's data, shell execution | **normal**: ≥ 3 `TCxx` (`happy` + boundary/edge/error/security); review: 3 hypotheses, 1 mutation, ≥ 40 characters |
| 9–10 | auth, permissions, secrets, crypto, payments, personal data | **strict**: ≥ 5 `TCxx` (`happy` + boundary/edge/error + `security`); review: 5 hypotheses, 2 mutations, ≥ 40 characters |

When unsure, take the higher score. A missing line counts as 10. The thresholds are `[review]` in workflow.toml.

---

## The nine steps

```text
 Owner + Designer (Claude)          Coder (Antigravity Neon)           Reviewer (Antigravity Carbon)
 ─────────────────────────          ────────────────────────           ─────────────────────────────
 1 explore / propose
   proposal (Risk), specs, design,
   tasks, tickets, checks.txt → push
 2 technical analysis + test cases
   analysis.md, questions, options
   owner confirms → fold in
   → test-cases.md (TC01…) → push
 3 owner approves spec + tickets + TCs
   **Approved:** → push → spec into the merge branch
                    ─────────────────► 4 openspec-apply-change
                                         one ticket = one commit + push
                                       5 coder-verify-change
                                         gate checks → verification.md
                                         → verify-coder → push
                                         → READY_FOR_REVIEW ──────────────► 6 review-change
                                                                              gate checks → independent review
                                                                              → mutate → compare with report
                                                                              → review.md → verify-review → push
                                       7 coder-fix-review ◄── CHANGES_REQUESTED
                                         → back to 5
                                                                            ✓ APPROVED
 8 owner says go ◄──────────────────────────────────────────────────────── reviewer asks the owner
                                                                            9 reviewer-merge-change
                                                                              verify-archive → archive → push
                                                                              → merge into the merge branch → push
 owner tests the change on the merge branch by hand
 → release-change: pull request change/NNNN-<name> → base branch, the owner merges it (outside the nine steps)
```

| # | Step | Who | How | Result |
|---|---|---|---|---|
| 1 | Explore, propose | Owner + designer | `openspec-explore`, `openspec-propose <description>` | Branch `change/NNNN-<name>` with proposal (Risk), specs, design, tasks, tickets (`openspec-to-tickets`), checks.txt; pushed |
| 2 | **Technical analysis + test cases** | Designer, owner confirms | `openspec-analyze-change` (right after step 1) | `analysis.md` with issues and questions; owner's decisions, `**Confirmed:**`; solutions folded in (`openspec-update-change`); black-box `test-cases.md` (`TC01`…); pushed |
| 3 | **Approve the spec** | Owner | read, edit or `openspec-update-change` | Designer records `**Approved:** YYYY-MM-DD` (locking tickets and `test-cases.md`), pushes, merges the spec-only branch into the merge branch (`verify-spec`), messages the coder `READY_TO_BUILD` |
| 4 | Code | Coder | `openspec-apply-change` | One ticket at a time, one commit per ticket, push after each |
| 5 | **Test + self-review** | Coder | `coder-verify-change` | `gate.py checks`, criteria ticked, `verification.md`, `verify-coder` passes, pushed, `READY_FOR_REVIEW` to the reviewer |
| 6 | **Review** | Reviewer | `review-change <name>` | `gate.py checks` in its own checkout, independent review, `mutate`, `review.md`, `verify-review` passes, pushed; CHANGES_REQUESTED to the coder, APPROVED to the designer and coder |
| 7 | Fix | Coder | `coder-fix-review` | Fix the "Must fix" items, back to step 5 (round N+1) |
| 8 | Go-ahead | Owner | answers the reviewer | The reviewer asks every time: what changed, what is left as Should fix / Nit, what to test by hand |
| 9 | Archive + merge | Reviewer | `reviewer-merge-change` | `verify-archive`, `openspec-archive-change` (delta specs → `specs/`), push the change branch, merge into the merge branch, push; MERGED to the designer and coder |

### Every step (and ticket): switch + pull at the start, push + release (`sync`) at the end

The remote is the hand-off. Whoever finishes a step—or a ticket commit—**pushes `change/NNNN-<name>` and releases it (`gate.py sync <name>`, which runs `git switch --detach`)** before moving on or notifying the next agent; whoever starts a step or ticket **switches to it and pulls it first**. That way no checkout or git worktree ever holds a pushed branch locked, and every agent or machine continues cleanly from the latest remote tip.

| When | Command |
|---|---|
| Start of a step or ticket | `git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>` |
| End of a step (and after every ticket commit in step 4) | `git push origin change/NNNN-<name>` (`-u` the first time) |
| Verify sync & release the branch (mandatory after every push) | `python3 openspec/scripts/gate.py sync <name>` (`GATE PASS`: clean tree, `0	0` with `origin/change/NNNN-<name>`, and automatically runs `git switch --detach`) |
| After pushing the merge branch (steps 3 and 9) | `git switch --detach` (never leave `<merge>` checked out either) |

- Push only change branches. The merge branch is pushed only in steps 3 (spec-only) and 9, and detached right after; the base branch never (pull requests only).
- `pull --ff-only` cannot fast-forward, or a push is rejected (`non-fast-forward`): the branch diverged. Stop and tell the owner. **Never** `--force`, `reset --hard` or `rebase` a shared branch.
- Not on the remote yet (`couldn't find remote ref`): skip the pull; the push at the end creates it, and `gate.py sync <name>` releases it.
- An agent that cannot push asks the user to push and run `gate.py sync <name>` before it notifies anyone.
- Never use `git switch --force` or `--ignore-other-worktrees` past "already used by worktree": if a branch is still checked out in another worktree, `gate.py sync` flags it and that worktree must release it (`git switch --detach`).

### Step 2: technical analysis

The spec from step 1 says *what*. Before the owner approves it, the designer looks at the change from four angles and settles every finding with the owner, so problems surface on paper rather than in review:

| Angle | What the designer looks at |
|---|---|
| **Tech stack** | libraries, framework features and versions; fit with the component's stack; every target (iOS, Android, server PHP version); is a new dependency worth it |
| **System design** | components and data flow, API contract, schema and migrations, where state lives, failure halfway, retries, concurrency, offline and slow networks, performance limits |
| **System thinking** | effects on other parts, users, operations, other changes in progress; old app versions against the new server; existing data; rollback; long-term cost |
| **Security** | who could attack and how: authentication, authorization, validation, secrets in the app or git, tokens on the device, personal data in logs, rate limits, uploads, deep links; raise the risk score when warranted |

`analysis.md` lists issues (`A1`, …: angle, severity, options, recommendation) and questions (`Q1`, …: with a suggested answer). The designer explains until the owner understands; the owner accepts, picks another option, or drops each item. When the owner confirms, the designer records the decisions and `**Confirmed:** YYYY-MM-DD`, folds the solutions into the change, writes black-box test cases (`TC01`, …, `auto` and `manual`) in `test-cases.md` before any code exists, and pushes. The gate refuses `**Approved:**` without a confirmed analysis (all four sections) and a valid `test-cases.md` covering every scenario and non-prefactor ticket. Small changes still get the step, briefly.

### Tickets

A ticket is one focused piece of the requirements: its scenarios, its blockers (lower-numbered tickets only) and acceptance criteria that say what proves them. Tickets keep the coder's context small; they are **not** tested one by one. The coder builds ticket after ticket without running the full suite (the build may be red in between), then tests the whole change once in step 5 and only then ticks the criteria. In `tickets/` the coder changes only `**Status:**` (todo → doing → done) and the ticks; anything wrong in a ticket goes back to the designer.

---

## The gate: `gate.py`

Agents can be "lazy": report "ran it, green" without running it, or write tests that check nothing. Reviewers can be lazy too. So every hand-off goes through `openspec/scripts/gate.py`, which replaces claims with evidence.

| Command | Who | Catches |
|---|---|---|
| `gate.py info` | anyone | prints the project settings, standards status, and which role this checkout is |
| `gate.py standards` | designer, anyone | `openspec/standards.md` (`S1`–`S10`) missing or incomplete; `openspec/project-standards.md` still `DRAFT`, missing required sections, missing sequential `PS1`… rules, or missing `**Confirmed:** YYYY-MM-DD` |
| `gate.py sync <name>` | anyone | Uncommitted changes, branch not pushed yet, local commits not pushed, remote commits not pulled, diverged branch, merge-branch commits leaked into the change branch, or another worktree holding the branch; automatically runs `git switch --detach` once clean and `0/0` with `origin` |
| `gate.py checks <name> --role coder\|reviewer` | coder, reviewer | Branch behind or diverged from `origin` (or unpushed for reviewer); runs the check of every touched component (from workflow.toml), `openspec validate --strict` and every `checks.txt` line. Writes a signed log `evidence/round-N-<role>.txt` tied to the commit. Editing the log by hand is detected; changing code afterwards makes it stale |
| `gate.py mutate <name> --role coder\|reviewer --file … --old … --new … --cmd …` | coder, reviewer | Branch behind or diverged from `origin` (or unpushed for reviewer); breaks the code on purpose, runs the test, restores. Tests still green (`SURVIVED`) = they do not check that behaviour. Refuses test files, code the change did not touch, and a test command that already fails on unbroken code |
| `gate.py tickets <name>` | designer, coder | Branch behind or diverged from `origin`, finished (`done`) tickets whose commits are not pushed yet; malformed tickets, gaps in numbering, forward dependencies, unknown components, missing criteria, scenarios in no ticket, tasks.md groups not matching tickets; project standards & step 2 (an approved proposal needs confirmed `project-standards.md`, confirmed `analysis.md` and a valid `test-cases.md` covering every scenario, ticket and risk minimum). Prints the next ticket and its `TCxx` IDs |
| `gate.py skeleton <name> --role …` | coder, reviewer | Prints a round frame listing every scenario, `TCxx` test case, ticket, changed file, lesson and open item, so nothing is skipped |
| `gate.py verify-coder <name>` | coder | Branch behind/diverged from `origin` or unpushed code/ticket commits; no evidence, stale evidence, failing checks not explained, scenarios / `test-cases.md` (`TCxx`) / tickets not covered, `test-cases.md` edited after approval, unticked tasks not explained, review items not answered, disabled tests, secrets in the diff; **and against a lazy hand-off:** `file:line` references that do not exist, coverage or `auto` `TCxx` without a test `file:line`, a self-review without `file:line` or copied from the last round, a ticket that changes code but no test, tests or assertions removed without a reason, new tests without assertions, too few own mutations or a surviving one, merge-branch commits in the change branch |
| `gate.py verify-review <name>` | reviewer | Branch behind/ahead/diverged from `origin`; checks not re-run, run in the coder's checkout, APPROVED with red or mismatching checks or while verify-coder fails, missing scenarios / `TCxx` test cases / tickets (each `pass` or `fail`) / files read / lessons, thin checklist, too few hypotheses or mutations for the risk, SURVIVED mutations ignored, previous round not re-checked; **and against a lazy review:** `file:line` references that do not exist, coverage or `auto` `TCxx` without a test `file:line`, findings without `file:line`, files read without a note, hypotheses without evidence or result, a confirmed hypothesis with nothing to fix, mutations repeating the coder's, text copied from verification.md or the last round |
| `gate.py verify-spec <name>` | designer | Merging into the merge branch before approval, confirmed `project-standards.md`, confirmed analysis or valid `test-cases.md`, with invalid tickets, with code already on the branch, or behind/unpushed |
| `gate.py verify-archive <name>` | reviewer | Archiving without APPROVED, a last review that fails the gate, code changed after the reviewed commit, uncommitted files, or branch behind/unpushed |

The gate checks *whether* the work was done, and that the written report points at real code and real tests. *Whether it is right* is the reviewer's judgement. Both skills list what a lazy hand-off and a lazy review look like; the owner reads `review.md` before saying go in step 8.

## The board: `board.py`

```bash
python3 openspec/scripts/board.py --fetch     # --all to list finished changes too
```

It derives everything from git (local and remote change branches, worktrees, the files at each branch tip): the step each change is at, who holds its branch, whether the local branch is ahead of or behind the remote, and whose turn it is. Nobody updates it by hand.

With the hooks installed (`sh openspec/scripts/install-hooks.sh`, once per clone), the board is also written to the ai-memory page `[memory] status_page` after every commit, checkout or merge (in the background; unchanged content is not rewritten). Force a write with `board.py --publish`; errors go to `$(git rev-parse --git-common-dir)/openspec-board.log`.

---

## Rules

- **Branch names:** `change/NNNN-<name>`, `NNNN` = the highest number among local and remote `change/*` branches + 1 (the first is `0001`). Always created from the base branch, by the designer. Keep branches on the remote after merging so numbers are never reused.
- **Analysis before approval; approval before code.** The coder starts only on a proposal with `**Approved:**` and tickets that pass `gate.py tickets`.
- **One ticket at a time**, in dependency order, one commit each (`<name> TNN: <title>`), pushed.
- **Nobody trusts anybody:** the reviewer always runs `gate.py checks` itself and reads the diff. A result that differs from `verification.md` is [Blocking].
- **Every hand-off needs `GATE PASS`** (`verify-coder`, `verify-review`, `verify-archive`). When the gate fails, fix the work, never the gate or the evidence.
- **Severity:** [Blocking] (prevents APPROVED), [Should fix], [Nit].
- **Every finding lets the coder act alone:** `file:line`, what is wrong, what is expected, how to verify. Checkable by a command → also a line in `checks.txt`.
- **Disagreeing with an item?** Never skip it silently: `RN.k → won't fix because …` in "Response to review round N".
- **Repeated mistakes** become lessons in `lessons.md` (`L<n>`, never renumbered). Every review checks each one.
- **More than 3 rounds still failing:** the reviewer stops and the owner decides (narrow the scope, redesign, split).
- **Only two merges into the merge branch:** the designer's spec-only merge at approval (step 3, `verify-spec`), and the reviewer's merge of the finished change with the owner's go-ahead (step 9). Nobody merges into or pushes the base branch: it changes only through pull requests the owner merges on GitHub.

## Skills

| Skill | Used by | Step |
|---|---|---|
| `openspec-setup-standards` | designer + owner | once after install (before first approval), or when stack/domain changes |
| `openspec-explore`, `openspec-propose`, `openspec-update-change` (OpenSpec; all three patched by the kit) | designer | 1–3 |
| `openspec-to-tickets` | designer | 1, 3 |
| `openspec-analyze-change` | designer | 2 |
| `openspec-apply-change` (OpenSpec; patched by the kit) | coder | 4 |
| `coder-verify-change` | coder | 5 |
| `review-change` | reviewer | 6 |
| `coder-fix-review` | coder | 7 |
| `reviewer-merge-change`, `openspec-archive-change` (OpenSpec) | reviewer | 8, 9 |
| `release-change`, `hotfix` | any agent the owner asks | after 9; outside the steps |
| `openspec`, `openspec-sync-specs` (OpenSpec) | anyone | where things stand; sync specs early |

Skills live in `.agents/skills/` (read by Antigravity); `.claude/skills/` holds symlinks for Claude Code. `openspec update` regenerates the OpenSpec skills and may drop the kit's patch to `openspec-propose`, `openspec-update-change`, `openspec-apply-change` and `openspec-explore`: re-run the kit installer afterwards.

### Agent setup

- **Designer:** Claude Code in the designer's checkout. Start each change with `/openspec-explore` or `/openspec-propose`.
- **Coder:** Antigravity in the coder's checkout, model **Neon**. A new conversation per change or round: "apply change <name>", then "verify change <name>".
- **Reviewer:** Antigravity in the reviewer's checkout, model **Carbon**. A new conversation per review round: "review change <name>". A fresh context keeps the reviewer from being led by the coder's reasoning.
- Connect each tool to ai-memory once (e.g. `ai-memory install-mcp --client <tool> --apply`), and keep `.ai-memory.toml` in the repository so all agents use the same workspace and project.

---

## Spec format

Plain Markdown. Each requirement uses **SHALL/MUST** and has at least one scenario in **WHEN / THEN** form. A change's delta spec holds only the difference:

```markdown
## ADDED Requirements

### Requirement: Password reset by email
The system SHALL let a user request a password reset link by email.

#### Scenario: Known email
- **WHEN** a user submits an email that belongs to an account
- **THEN** the server answers 202 and sends one reset email

#### Scenario: Unknown email
- **WHEN** a user submits an email with no account
- **THEN** the server answers 202, sends nothing, and takes as long as for a known email

## MODIFIED Requirements
### Requirement: <existing name>   ← the WHOLE requirement after the change

## REMOVED Requirements
### Requirement: <name>
```

On archive, OpenSpec applies ADDED, MODIFIED, REMOVED and RENAMED to `specs/<capability>/spec.md`.

## CLI

| Command | What |
|---|---|
| `openspec list` | changes in progress (`--specs` for specs) |
| `openspec show <name>` | one change or spec |
| `openspec status --change <name>` | which artifacts exist or are missing |
| `openspec validate <name> --strict` | format check (`--all` for everything) |
| `openspec update` | refresh the OpenSpec skills after upgrading (then re-run the kit installer) |

Docs: https://openspec.dev/docs
