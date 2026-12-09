---
name: hotfix
description: Fix an urgent bug in the base branch (production) outside the OpenSpec nine steps - create hotfix/<name> from production, make the smallest fix with a test, run the component checks, push, and open two pull requests, into production and into the merge branch (develop), which the owner merges on GitHub. Never merges anything itself. Use when the owner says "hotfix", "sửa gấp trên production", "urgent fix".
---

# Hotfix

A hotfix skips the proposal, tickets and review rounds because production is broken now. It is still small, tested and visible: the owner merges it on GitHub, and it goes into the merge branch too, so the next release does not undo it.

Base branch `<base>` (production) and merge branch `<merge>` (develop): from `python3 openspec/scripts/gate.py info`. Any agent may do this when the owner asks.

## 1. Branch from the base branch

```bash
git status --short                      # must be empty
git fetch origin
git switch -c hotfix/<short-name> origin/<base>
```

Confirm with the owner what is broken and what "fixed" means (the expected behaviour, how to reproduce). Unclear → ask before coding.

## 2. Fix, smallest possible

- First a test that fails because of the bug, then the fix that makes it pass. No refactoring, no other improvements, no dependency changes.
- Run the check of each touched component (the `check` commands `gate.py info` lists, e.g. `cd server && vendor/bin/pint --test && php artisan test`). All green, or tell the owner exactly what failed.
- Prove the test: break the fix on purpose, run the test, watch it fail, restore (`git checkout -- <file>`).
- Read `openspec/standards.md` (`S1`–`S10`), `openspec/project-standards.md` (`PS1`…) and `openspec/lessons.md`; the hotfix must not break any of them.

Commit (`hotfix: <what>`), push (`git push -u origin hotfix/<short-name>`), and release the branch (`git switch --detach`) so it never stays locked in a worktree.

## 3. Two pull requests, the owner merges

```bash
gh pr create --base <base>  --head hotfix/<short-name> --title "Hotfix: <what>" --body-file <scratch>/hotfix.md
gh pr create --base <merge> --head hotfix/<short-name> --title "Hotfix into <merge>: <what>" --body-file <scratch>/hotfix.md
```

The body: the bug and how to reproduce it, the cause (`file:line`), the fix, the test that proves it, the checks run and their result, and the risk. The branch started from `<base>`, so it merges cleanly into both unless `<merge>` changed the same lines; then tell the owner which files conflict.

Never merge either pull request yourself. Without `gh`, give the owner the two compare links (`https://github.com/<org>/<repo>/compare/<base>...hotfix/<short-name>?expand=1`, the same with `<merge>`).

## 4. Tell everyone

Give the owner both links. `memory_message_send` `[hotfix] <what>: PR open` to the designer, the coder and the reviewer, so change branches in progress know `<base>` moved. If the bug shows a gap in `openspec/specs/`, tell the designer: the spec is fixed later through a normal change.
