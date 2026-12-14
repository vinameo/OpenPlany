---
description: View compact OpenSpec progress, recent orchestrator logs, and OpenCode Go token usage
---
Run a lightweight read-only status check via Bash (do NOT start workers) and present a concise dashboard in Vietnamese:

1. Run `openspec list` to show active vs remaining changes and task counts.
2. Run `node scripts/opsx-helper.mjs status` to read the last 20 lines of the orchestrator progress log.
3. Run `opencode stats --days 1 --models` to display today's model breakdown across OpenCode Go.
4. Run `git log --oneline -n 5` to show the latest completed atomic commits.
