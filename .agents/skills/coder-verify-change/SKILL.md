---
name: coder-verify-change
description: Coder (Antigravity on the Neon model, ai-memory agent from workflow.toml [agents.coder]) step after implementing every ticket of an OpenSpec change - self-review the diff against the specs, commit, run openspec/scripts/gate.py checks on every touched component, tick the acceptance criteria whose proof passed, write verification.md that passes gate.py verify-coder, commit, push the change branch and notify the reviewer through ai-memory. Use when implementation is done, or the user says "verify change", "test and self-review", "hand in for review".
---

# Coder: test and self-review an OpenSpec change

You are the **coder**. Your job ends when the reviewer has everything it needs. The reviewer re-runs every check in its own checkout and compares its evidence with yours: a claim that does not match is a blocking finding. A failing or skipped check reported clearly is always better than a hidden one.

Your hand-off is accepted only when `python3 openspec/scripts/gate.py verify-coder <name>` prints `GATE PASS`.

**What the gate refuses** (so do not try):

- A `file:line` that does not exist at your commit. Every reference in verification.md is checked.
- A scenario line without a test `file:line` that proves it (or `manual: <steps>` when no automated test can exist); an `auto` test case (`TC01`, … from `test-cases.md`) without a test `file:line`; a ticket line without a `file:line`.
- Editing `test-cases.md`, `openspec/standards.md` or `openspec/project-standards.md` after approval: black-box test cases and engineering standards are fixed by the designer and the owner.
- A "Self-review" with no `file:line`, or copied word for word from your previous round.
- A ticket whose commits change product code but no test, unless its "Ticket coverage" line says `TNN: no test because …`.
- A test file that loses test cases or assertion lines against the base branch, unless you write `<test file>: removed because …`. New test cases with no assertion line.
- Fewer of your own mutations than the risk asks (1, or 2 when strict), or one that `SURVIVED` without a new test.
- A change branch that contains commits of the merge branch (`git merge develop` into a change branch is never allowed), is behind or diverged from `origin/change/NNNN-<name>`, or has unpushed code commits when `verify-coder` runs.

**What a lazy hand-off looks like** (the reviewer looks for exactly these):

- Tests that call the code and assert nothing, or assert what the code returns today instead of the value the spec names.
- Only the happy path tested; no test for the error, the empty input, the unauthorized user or the limit.
- "Self-review: none" on a change of more than a few lines.
- A self-mutation on a log message or a constant nobody reads, chosen because it is sure to be killed.

## 0. Setup

- `python3 openspec/scripts/gate.py info`: the line marked "← this checkout" must be the coder. If it is the reviewer or designer, stop: you are in the wrong folder.
- Re-enter `change/NNNN-<name>` and pull first (the last ticket's `gate.py sync` detached HEAD): `git fetch origin && git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>`, then confirm with `git branch --show-current`. Cannot fast-forward → the branch diverged: stop and tell the user. Never force, rebase or reset.
- Round `N` = (number of `## Round` headings in `review.md`, 0 if missing) + 1.
- Read `openspec/standards.md` (`S1`–`S10`), `openspec/project-standards.md` (`PS1`…) and `openspec/lessons.md` (`L1`…) before you self-review: the review checks every standard and lesson.

## 1. Self-review before testing

Read the full diff (`git diff <base>...HEAD`, base from `gate.py info`, plus uncommitted changes) as a strict reviewer would, then fix what you find:

- [ ] `python3 openspec/scripts/gate.py tickets <name>` shows every ticket `done`, each with its own commit `<name> TNN: …` (`git log --oneline <base>..HEAD`). Re-read every ticket's "Acceptance criteria" against the code: each has the code and the test it names. Do not tick them yet (step 4). A ticket you could not finish stays `doing` and is explained in verification.md as `TNN → not done because …`.
- [ ] Every requirement and scenario in `specs/**/spec.md` and every `auto` row in `test-cases.md` is implemented, with a test passing that exact input and asserting that exact expected result (one that would **fail** without the code). A test that runs the code without asserting the result is not a test: fix it.
- [ ] Every task in `tasks.md` is `[x]`, and each tick is true. A task you could not do stays `[ ]` and is explained in verification.md.
- [ ] Nothing outside the proposal's scope (lesson L1). An unavoidable extra change is listed in verification.md with the reason.
- [ ] Errors and edge cases from the scenarios are handled: empty input, network failure and timeouts, unauthorized, not found, framework-generated errors (L2).
- [ ] No secrets, `.env`, keys, keystores, tokens, large binaries, generated output or debug leftovers (`print`, `debugPrint`, `dd()`, `dump()`, `console.log`, commented-out code). No `skip:`, `solo:`, `->skip()`, `->only()`, `markTestSkipped()` added to tests.
- [ ] Complies with `openspec/standards.md` (`S1`–`S10`: UI states & uniform API errors, layering & strict types, DB indexes/transactions/UTC/non-float money, timeouts & idempotency, server authz/IDOR/escaping, boundary-only deterministic mocks, no silent catches & redacted logs, bounded queries/streams & resource cleanup, `.env.example` & fail-fast config, backward-compatible API/migrations), `openspec/project-standards.md` (`PS1`…), the repository's `AGENTS.md`, and surrounding conventions.
- [ ] You did not edit `proposal.md`, `specs/`, `design.md`, `analysis.md`, `test-cases.md`, `checks.txt`, `openspec/standards.md` or `openspec/project-standards.md`. If one of them is wrong, stop and tell the user.

## 2. Commit the code

The evidence must belong to a commit. Round 1 code is already committed ticket by ticket. Commit whatever self-review changed; skip when `git status` is clean. When a fix belongs to one ticket, name it: `<name> TNN fix: …`.

```bash
git add -A -- . ':(exclude)openspec/changes/<name>/verification.md'
git commit -m "<name>: round N code"
git push origin change/NNNN-<name>
```

## 3. Run the gate checks

```bash
python3 openspec/scripts/gate.py checks <name> --role coder
```

It runs the check of every touched component (commands in `openspec/workflow.toml`), `openspec validate --strict`, and every command in the change's `checks.txt`, and writes `openspec/changes/<name>/evidence/round-N-coder.txt`. Never edit that file; the gate detects it.

- A check **FAILs** → fix the code, commit and push again (step 2), run the gate again, until green. Hand off a red check only if you truly cannot fix it, explained in verification.md.
- A check is **NOT_RUN** because dependencies are missing (`vendor/`, `.dart_tool/`, `.env`): run the `setup` command the gate printed (restoring locked dependencies is allowed; adding or upgrading them is not), then run the gate again. If it needs a device, a server or an account you do not have, explain it in verification.md with the steps the owner must do by hand.
- Any later code change makes the evidence stale: commit, then run the gate again.
- Manual checks `checks.txt` cannot express (a real phone, a push notification) go into verification.md as steps for the owner.

## 3b. Break your own code (mutations)

Prove your tests catch real bugs before the reviewer tries. Risk light or normal: at least 1; strict: at least 2.

```bash
python3 openspec/scripts/gate.py mutate <name> --role coder --file <path> \
  --old '<exact code you added>' --new '<broken code>' --cmd '<focused test command>'
```

Pick the behaviour that matters most: a condition, a limit, an authorization or validation check, an error path. The gate refuses test files, code the change did not touch, and a command that already fails on unbroken code. `SURVIVED` → a test is missing: add it, commit and push (step 2), run step 3 again, then mutate again (results on an older commit do not count). Mention every `C<N>.<k>` under "Mutation testing" in verification.md.

## 4. Tick the ticket criteria

This is the first time the whole change is tested, so failures between tickets show up here: fix them in step 3's loop. Once the checks are green, tick `[x]` each acceptance criterion whose proof passed (the named test passes in the evidence output, or the named command succeeded). A criterion without a passing proof stays `[ ]`, explained as `TNN → not done because …`. Ticking edits only `openspec/changes/<name>/`, so the evidence stays valid.

## 5. Write verification.md

Generate the round frame and append it (create the file if missing; never rewrite earlier rounds):

```bash
python3 openspec/scripts/gate.py skeleton <name> --role coder >> openspec/changes/<name>/verification.md
```

Fill every `{{FILL}}`, in English:

- **Checks:** filled from the evidence. Add key output lines (test counts, grep output) copied from the evidence, never retyped.
- **Could not run:** one line per check that did not PASS: name, reason, the owner's manual steps. Otherwise `None.`
- **Spec coverage:** for each scenario, the code `file:line` and the test `file:line` that proves it (the line of the assertion, not the file header).
- **Test case coverage:** for each `auto` row `TCxx` of `test-cases.md`, the test `file:line` asserting that exact expected result for that input (`manual` rows are pre-filled for the owner on the merge branch).
- **Ticket coverage** (round 1): for each ticket, its commit and, per acceptance criterion, the test `file:line` or command that proves it.
- **Self-review:** what you fixed (`file:line`), any out-of-scope change and why, any test removed or weakened (`<test file>: removed because …`), and the risky spots the reviewer should look at (`file:line`). Written fresh each round.
- **Mutation testing:** each `C<N>.<k>` and which behaviour it proves.
- **Response to review round N-1** (N > 1): one line per `R<N-1>.k`: `R1.1 → fixed at file:line, verified by …`, or `R1.1 → won't fix because …` with a concrete reason (spec reference, test, measurement). Never skip an item.

```bash
python3 openspec/scripts/gate.py verify-coder <name>
```

`GATE FAIL` → fix verification.md or the code (code changes: back to step 2). Read every `!` warning and fix it or explain it under "Self-review".

## 6. Commit the report and push

```bash
git add openspec/changes/<name>/
git commit -m "<name>: round N ready for review"
git push origin change/NNNN-<name>
python3 openspec/scripts/gate.py sync <name>   # must print GATE PASS (also runs git switch --detach)
```

This commit only touches `openspec/changes/<name>/`; if it touches code, the evidence is stale: back to step 3. `gate.py sync` verifies `0/0` with `origin` and automatically detaches HEAD so `change/NNNN-<name>` is free for the reviewer and any other worktree. A rejected push (`non-fast-forward`) means someone else pushed: stop and tell the user; never force. If you cannot push, ask the user to push and run `gate.py sync <name>` before notifying.

## 7. Notify the reviewer through ai-memory

`memory_message_send` with:

- `from_workspace`/`to_workspace` and `from_project`/`to_project` from `gate.py info` (ai-memory line)
- `from_agent`: the coder's agent name; `to_agent`: the reviewer's (both from `gate.py info`). If `to_agent` is rejected, send again without it.
- `subject: "[openspec] <name> round N: READY_FOR_REVIEW"`
- `nature: "measured"`, `evidence: "commit <sha>; openspec/changes/<name>/verification.md round N; evidence/round-N-coder.txt"`
- `body`: change, branch, commit, one-line check summary, and the points the reviewer should check closely. The message is a pointer: details live in the repository.

## 8. Report to the user

Round N, the gate summary line, what could not be verified, and that the reviewer has been notified. Remind the user to run `review-change <name>` in the reviewer's checkout.
