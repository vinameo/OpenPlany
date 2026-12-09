---
name: reviewer-merge-change
description: Reviewer (Antigravity on Carbon) final step of the OpenSpec workflow - right after its own review round of a change is APPROVED, show the owner what was approved and ask for the go-ahead; with it, check the change with openspec/scripts/gate.py verify-archive, archive it (merging its delta specs into openspec/specs/), push the change branch, merge it into the merge branch (develop) and push, then tell the designer and the coder. Never touches the base branch (production), which changes only through pull requests. Use after review-change ends APPROVED, or when the user says "archive and merge", "merge change", "merge into develop".
---

# Archive an approved change and merge it into the merge branch

You reviewed this change and approved it. Now the owner decides whether it goes into the merge branch (`<merge>`, e.g. develop). Archiving and merging change a shared branch, so each needs the owner's explicit go-ahead **every time**: your own APPROVED verdict is not enough.

Work in your own checkout (the reviewer `folder` in `openspec/workflow.toml`).

## 1. Ask the owner

1. `python3 openspec/scripts/gate.py info`: base branch (`<base>`, e.g. production), merge branch (`<merge>`), remote, owner, agent names.
2. Tell the owner, in a short message:
   - the change, its branch, the risk score and the number of review rounds;
   - what it does, in one or two sentences from `proposal.md`;
   - anything your review left as [Should fix] or [Nit] and not fixed;
   - any new lesson in `openspec/lessons.md` (`git diff <base>...origin/change/NNNN-<name> -- openspec/lessons.md`);
   - what the owner should test by hand on `<merge>` after the merge: every `manual` row from `openspec/changes/<name>/test-cases.md` (`TCxx`: input/precondition → expected result), plus any manual steps listed under "Could not run" in `verification.md`.
3. Ask: **"OK to archive `<name>`, merge it into `<merge>` and push?" Stop until the owner says yes. A "no" or "wait" ends this skill: tell the designer and the coder (`memory_message_send`, subject `[openspec] <name>: merge on hold`) with the owner's reason.

## 2. Archive on the change branch

```bash
git fetch origin
git switch change/NNNN-<name> && git pull --ff-only origin change/NNNN-<name>
git status --short                                         # must be empty
python3 openspec/scripts/gate.py verify-archive <name>     # must print GATE PASS
```

Then run the **openspec-archive-change** skill for `<name>`: it merges the delta specs into `openspec/specs/` and moves the folder to `openspec/changes/archive/YYYY-MM-DD-<name>/`. Check that `openspec/specs/` reads well after the merge, then:

```bash
git add openspec/
git commit -m "<name>: archive"
git push origin change/NNNN-<name>
python3 openspec/scripts/gate.py sync <name>               # must print GATE PASS (also runs git switch --detach)
```

`GATE FAIL` → do not archive. Tell the owner what failed. Code changed after your reviewed commit means a new review round (`review-change`), not an archive.

## 3. Merge into the merge branch

```bash
git fetch origin
git switch <merge> && git pull --ff-only origin <merge>
git merge --no-ff change/NNNN-<name> -m "Merge change/NNNN-<name>"
git push origin <merge>
git switch --detach
```

- **Merge conflict** (usually with another change already in `<merge>`): `git merge --abort`, `git switch --detach`, stop and tell the owner, the designer and the coder which files conflict. **Never merge `<merge>` into the change branch**: the change must stay releasable on its own, and the gate refuses it. With the owner's OK, the coder resolves on a separate branch: `git switch -c merge/NNNN-<name> origin/<merge>`, `git merge --no-ff change/NNNN-<name>`, resolve, run the component checks, push `merge/NNNN-<name>`, `git switch --detach`. You review only what the resolution changed (`git show --remerge-diff <that merge commit>`), then `git switch <merge> && git merge --ff-only origin/merge/NNNN-<name> && git push origin <merge> && git switch --detach`.
- **Push rejected** (someone pushed `<merge>` meanwhile): on `<merge>` only, `git reset --hard origin/<merge>` (your local merge commit is the only thing lost), merge again, push and `git switch --detach`. Never force-push.
- Keep the change branch on the remote, so its number is never reused.
- **Never merge into or push `<base>`** (production). It is protected and changes only through pull requests the owner merges on GitHub, after testing the change on `<merge>` by hand; then the owner asks for `release-change`, a pull request from this change branch into `<base>`.

## 4. Tell everyone

`memory_message_send` with workspace/project from `gate.py info`, `from_agent`: your reviewer agent name, `nature: "measured"`, `evidence: "<merge> at <merge commit sha>"`, to the designer and to the coder:

- `subject: "[openspec] <name>: MERGED into <merge>"`
- `body`: the change, the merge commit, any new lesson, and "the owner tests <merge> by hand before a release to <base>".

Tell the owner it is done: the merge commit, and the list of things to test by hand from step 1. `python3 openspec/scripts/board.py --fetch` should now list the change as merged into `<merge>`, not yet in `<base>`.
