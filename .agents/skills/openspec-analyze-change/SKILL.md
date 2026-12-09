---
name: openspec-analyze-change
description: Designer (Claude Code) step 2 of the OpenSpec workflow - the technical analysis and independent black-box test design of a proposed change before the owner approves it. Read the proposal, specs, design, tickets and the code the change touches; analyse it from four angles (tech stack, system design, system thinking, security); write openspec/changes/<name>/analysis.md with numbered issues (A1...) and questions (Q1...), each with options and a recommendation; explain until the owner understands, record the owner's decisions and **Confirmed:**, fold the agreed solutions into the change, write openspec/changes/<name>/test-cases.md (black-box TC01... independent of code), commit and push. Use right after openspec-propose and openspec-to-tickets, or when the user says "analyse change", "technical analysis", "test cases", "step 2".
---

# Step 2: technical analysis

The spec written in step 1 says *what* to build. Before the owner approves it, look at the change from four angles to find what is wrong, missing or risky, and settle with the owner how to handle each point. Problems found on paper are cheap; found by the reviewer, they cost a round; found in production, much more.

You do not write feature code. You may read any code, run read-only commands, and try small experiments in a scratch folder.

## 0. Setup

- `python3 openspec/scripts/gate.py info`: owner, base branch, components, and whether `openspec/project-standards.md` is confirmed. If `project-standards.md` is still `DRAFT` (check with `python3 openspec/scripts/gate.py standards`), run **openspec-setup-standards** with the owner first or alongside this step: the gate blocks `**Approved:**` until `project-standards.md` has `**Confirmed:** YYYY-MM-DD`.
- Switch to `change/NNNN-<name>` and pull first (step 1's `gate.py sync` detached HEAD): `git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>` (cannot fast-forward → stop and tell the owner).
- `python3 openspec/scripts/gate.py tickets <name>` must pass its ticket checks (the step 2 notes it prints are expected). No tickets yet → run **openspec-to-tickets** first.

## 1. Read

`proposal.md`, `specs/**/spec.md`, `design.md`, `tasks.md`, `tickets/`, `checks.txt`, `openspec/standards.md` (`S1`–`S10`), `openspec/project-standards.md` (`PS1`…), `openspec/lessons.md`, the main specs the change modifies (`openspec/specs/…`), and the code the change will touch: grep for it, read the files and their callers. For a framework question, read the installed source (`vendor/`, the Flutter SDK, the pub cache) rather than memory.

## 2. Analyse from four angles

| Angle | What to look at |
|---|---|
| **Tech stack** | Libraries, framework features and versions the change relies on; do they fit what the component already uses; do they work on every target (iOS and Android, supported OS versions, the server's PHP version); is a new dependency worth it, or does something in place do the job; licence and maintenance of a new package. |
| **System design** | Which components change and how data flows between them; API contract (routes, payloads, status codes, versioning); database schema and migrations; where state lives (server, device storage, cache); failure halfway, retries, idempotency, concurrency; offline behaviour and slow networks on mobile; performance and limits (pagination, payload size, N+1 queries). |
| **System thinking** | Effects on other parts of the system, on users, on operations and on other changes in progress; old app versions still in users' hands talking to the new server; data already in production; long-term cost and technical debt; how to roll back or switch it off. |
| **Security** | Who could attack and how: authentication, authorization (can user A reach user B's data?), input validation on the server, mass assignment, injection, secrets in the app bundle or in git, tokens on the device (secure storage), personal data in logs and analytics, rate limits, file uploads, deep links. Raise the `**Risk:**` score when it is warranted (minimums in openspec/README.md). |

Check every universal rule in `openspec/standards.md` (`S1`–`S10`), every project rule in `openspec/project-standards.md` (`PS1`…), and every lesson in `openspec/lessons.md` (`L1`…) against the design: any standard or lesson the design would violate or leaves ambiguous is an issue (citing `S<n>`, `PS<n>` or `L<n>`), and any deliberate exception must be confirmed by the owner and recorded under `## Decisions`.

## 3. Write analysis.md

`openspec/changes/<name>/analysis.md`:

```markdown
# Technical analysis: <name>

## Tech stack
<findings, or "No impact: <one sentence why>">

## System design
…

## System thinking
…

## Security
…

## Issues and options
| ID | Angle | Severity | Issue | Options (recommended in bold) | Owner's decision |
|---|---|---|---|---|---|
| A1 | Security | Blocking | … | **a) …** / b) … | |

## Questions for the owner
- Q1. … (suggested answer: …) → owner:

## Decisions
<filled after the owner answers: what changes in the proposal, specs, design, tickets>
```

- Severity: **Blocking** (the change is wrong or unsafe as designed), **Should fix**, **Nit**.
- Every issue has at least one option and a recommendation with its reason.
- Ask instead of guessing: anything the spec leaves open that the coder or reviewer would otherwise decide becomes a question, with your suggested answer.
- Small changes (risk 1–3) still get every section, briefly: an angle with no impact says so in one sentence.

Commit, push (`<name>: technical analysis`), and run `python3 openspec/scripts/gate.py sync <name>` (`GATE PASS`, which also detaches HEAD to release the branch), so the owner or any other worktree can pull it without lock errors.

## 4. Present and iterate

Present the issues and questions to the owner in plain words, most severe first. Explain until the owner understands; for each item the owner accepts your recommendation, picks another option, or drops it. Unanswered items → ask again. Do not move on while an item is open.

## 5. Record and fold in

When the owner **confirms they understand and agree** with every item:

1. Re-enter `change/NNNN-<name>` and pull first (`git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>`), then fill the "Owner's decision" column, the answers after each question, and the "Decisions" section.
2. Add the last line `**Confirmed:** YYYY-MM-DD`.
3. Fold the agreed solutions into proposal, specs, design, tickets and checks.txt with **openspec-update-change** (and **openspec-to-tickets** for the tickets). Re-score `**Risk:**` if the analysis changed it.
4. Write `openspec/changes/<name>/test-cases.md` (section 6 below).
5. `python3 openspec/scripts/gate.py tickets <name>` → GATE PASS; `openspec validate <name> --strict`.
6. Re-enter `change/NNNN-<name>` if `openspec-update-change` detached HEAD (`git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>`), commit (`<name>: analysis confirmed and test cases`), push `change/NNNN-<name>`, and run `python3 openspec/scripts/gate.py sync <name>` (`GATE PASS`, releasing the branch to detached HEAD).

## 6. Write independent black-box `test-cases.md`

Before any feature code exists, lock the concrete test cases in `openspec/changes/<name>/test-cases.md` from `specs/`, `design.md`, `analysis.md` and `openspec/lessons.md` alone. That stops the coder from writing tests tailored to whatever implementation it happened to produce.

```markdown
# Test cases: <name>

Black-box test cases written before any code exists. The coder implements an automated test for every `auto` row and never edits this file; `manual` rows are checked by the owner on the merge branch.

| ID | Ticket | Mode | Category | Scenario | Input / Precondition | Expected result |
|---|---|---|---|---|---|---|
| TC01 | T01 | auto | happy | auth: Valid sign-in | POST `/api/login` with registered email and right password | 200 JSON with token; rate-limit counter untouched |
| TC02 | T01 | auto | boundary | auth: Email length limit | Email of 255 chars (last valid) vs 256 chars (first rejected) | 255 accepted; 256 returns 422 on field `email` |
| TC03 | T01 | auto | security | — | 6 concurrent POST `/api/login` requests with wrong password | At most 5 run password hash (401); 6th returns 429 |
| TC04 | — | manual | smoke | auth: Valid sign-in | Sign in on a real phone, background and reopen the app | Session stays signed in |
```

Rules (`gate.py tickets` checks them):

- **7 columns:** `ID | Ticket | Mode | Category | Scenario | Input / Precondition | Expected result`. Escape literal pipes inside cells as `\|`.
- **`ID`:** `TC01`, `TC02`, … sequentially from `01` without gaps.
- **`Ticket`:** every `auto` row names the ticket(s) (`T01`, …) responsible for writing its test; every non-prefactor ticket in `tickets/` must have at least one row. `manual` rows may write `—` (they are run by the owner on the merge branch).
- **`Mode`:** `auto` (must be proven by an automated test `test_file:line` in `verification.md` and `review.md`) or `manual` (checked by hand by the owner on the merge branch before release). Use `manual` only when no automated test can prove it (real hardware, push notifications, OS UI).
- **`Category`:** `happy`, `boundary`, `edge`, `error`, `security`, `regression`, or `smoke`.
- **`Scenario`:** `<capability>: <scenario name>` matching `specs/**/spec.md`, or `—` for cross-cutting / security / regression cases uncovered during the technical analysis. Every scenario in `specs/**/spec.md` must be covered by at least one row.
- **Concrete black-box vectors:** state literal inputs/preconditions and literal expected outputs (status codes, error envelopes, field names, exact limits, timing/concurrency/idempotency bounds per `S1`, `S3`, `S4`, `S5`, `S6`, `PS1`…, and `L2`, `L3`, `L6`, `L8`, `L9`, `L10`, `L11`), never internal implementation paths.
- **Minimums by risk:**
  - **Light (1–4):** ≥ 1 case, covering every scenario and non-prefactor ticket.
  - **Normal (5–8):** ≥ 3 cases, including `happy` and at least one negative/boundary (`boundary`, `edge`, `error`, or `security`).
  - **Strict (9–10):** ≥ 5 cases, including `happy`, at least one `boundary`/`edge`/`error`, and at least one `security`.

Then step 3: the owner approves the spec, the tickets and `test-cases.md` together; record it as in openspec-to-tickets step 7. Never write `**Approved:**` while `openspec/project-standards.md` is not confirmed (`gate.py standards`), `analysis.md` has no `**Confirmed:**`, or `test-cases.md` is missing; the gate rejects it.

The coder reads `analysis.md` and `test-cases.md`, implements every `auto` test case, and never edits either file.
