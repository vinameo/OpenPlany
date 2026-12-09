#!/bin/sh
# Install git hooks that keep the ai-memory status page of the OpenSpec changes up to date
# ([memory] status_page in openspec/workflow.toml). Hooks live in the shared .git, so they apply
# to every worktree of this clone. Each clone (each machine) runs this once. Safe to re-run.
#   sh openspec/scripts/install-hooks.sh
set -eu
hooks="$(git rev-parse --git-common-dir)/hooks"
mkdir -p "$hooks"
for name in post-commit post-checkout post-merge; do
  f="$hooks/$name"
  if [ -e "$f" ] && ! grep -q "openspec-board" "$f"; then
    echo "skipped $f: another hook is there; add the openspec-board lines by hand" >&2
    continue
  fi
  cat > "$f" <<'HOOK'
#!/bin/sh
# openspec-board: refresh the ai-memory status page of the OpenSpec changes.
# Runs in the background, never blocks git and never makes git fail.
# Installed by openspec/scripts/install-hooks.sh.
command -v ai-memory >/dev/null 2>&1 || exit 0
command -v python3 >/dev/null 2>&1 || exit 0
top="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
dir="$(git rev-parse --git-common-dir 2>/dev/null)" || exit 0
[ -f "$top/openspec/scripts/board.py" ] || exit 0
unset GIT_INDEX_FILE
nohup python3 "$top/openspec/scripts/board.py" --publish >> "$dir/openspec-board.log" 2>&1 < /dev/null &
exit 0
HOOK
  chmod +x "$f"
  echo "installed $f"
done
