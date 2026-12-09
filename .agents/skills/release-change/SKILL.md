---
name: release-change
description: Open the pull request that releases one OpenSpec change to the base branch (production) - after the change was merged into the merge branch (develop) and the owner tested it there by hand. The pull request goes from the change's own branch, which started from production, so each change is released on its own. Never merges the pull request; the owner merges it on GitHub. Use when the owner says "release <change>", "đưa lên production", "open the release PR", or asks which changes are ready to release.
---

# Release one change to the base branch

Change branches start from the base branch (`<base>`, e.g. production) and are merged into the merge branch (`<merge>`, e.g. develop) for testing. A change the owner has tested on `<merge>` is released by a pull request **from its own branch** `change/NNNN-<name>` into `<base>`: only that change goes out, not everything else waiting on `<merge>`.

Any agent may do this when the owner asks. You open the pull request; **the owner merges it on GitHub**. Never merge into or push `<base>`.

## 1. Pick the change

1. `python3 openspec/scripts/gate.py info`: `<base>`, `<merge>`, remote, owner.
2. `python3 openspec/scripts/board.py --fetch`: changes "Merged into `<merge>`, not in `<base>` yet" are the candidates. The owner names the one(s) to release; ask if unclear.
3. Confirm with the owner that they tested it on `<merge>`. No test, no release.

## 2. Check the branch

```bash
git fetch origin
git merge-base --is-ancestor origin/change/NNNN-<name> origin/<merge> && echo "in <merge>"   # must print it
git log --oneline origin/<base>..origin/change/NNNN-<name>      # only this change's commits, ending with "<name>: archive"
git ls-tree --name-only origin/change/NNNN-<name> openspec/changes/archive/ | grep -- "-<name>$"   # archived
```

- Not in `<merge>`, or not archived → it is not ready (`reviewer-merge-change` comes first). Stop and tell the owner.
- Commits after the one merged into `<merge>` → something changed after the owner's test. Stop and tell the owner.
- The log shows commits of other changes or of `<merge>` → the branch did not start from `<base>`. Stop and tell the owner; do not release it.

## 3. Open the pull request

```bash
gh pr create --base <base> --head change/NNNN-<name> \
  --title "Release NNNN <name>" \
  --body-file <scratch>/release-<name>.md
```

The body, in English: what the change does (from `proposal.md`, two or three sentences), the risk score, the review rounds and verdict (`review.md`), the merge commit in `<merge>`, what the owner tested by hand, any migration, configuration or app-store step the release needs (from `design.md` and `tasks.md`), and how to roll back. Without `gh`, give the owner the compare link: `https://github.com/<org>/<repo>/compare/<base>...change/NNNN-<name>?expand=1`.

If GitHub reports a **conflict** with `<base>` (another release or a hotfix changed the same lines): tell the owner. With the owner's OK, the coder merges `origin/<base>` into the change branch (allowed: it is still based on `<base>`), resolves, re-runs the component checks and pushes; the reviewer reviews only the resolution (`git show --remerge-diff <that merge commit>`). The pull request updates by itself. Never merge `<merge>` into the change branch.

## 4. Tell the owner

Give the pull request link and the checklist from the body. Send `[openspec] <name>: RELEASE PR` with the link to the designer and the reviewer (`memory_message_send`). After the owner merges it, `board.py --fetch` lists the change as Done.
