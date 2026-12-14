# Technical Specification: Claude Code + OpenCode Go + OpenSpec Pipeline

## 1. System Topology & Quota Economics

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ CLAUDE CODE (VS Code) — Native Anthropic Pro ($20/mo)                       │
│ Primary Model: Sonnet High (~25.9M non-cached tokens/week budget)           │
│                                                                             │
│ Responsibilities:                                                           │
│  1. Read light OpenSpec metadata (`openspec list`, `proposal.md`, `tasks`)  │
│  2. Dispatch tasks to headless `opencode run` via Bash -> `/tmp/opsx-...`   │
│  3. Parse ONLY `<45 line` digest via `node scripts/opsx-helper.mjs`         │
│  4. Answer 95% of Worker `STATUS: QUESTION` & record in `design.md`         │
│  5. Run $0 local deterministic gate (`openspec validate`, tsc, lint, test)  │
│  6. Archive (`openspec archive --yes`) & create atomic Git commits          │
│                                                                             │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │ Subagent: `.claude/agents/architect.md` (Model: Claude Opus)          │  │
│  │ Read-Only (`Read`, `Grep`, `Glob`) — Invoked ONLY on cross-module     │  │
│  │ architectural conflicts or Round-3 review deadlocks (<15 line ruling) │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
└───────────────┬─────────────────────────────┬───────────────────────────────┘
                │ Bash (`opencode run`)       │ Bash (`opencode run`)
                ▼                             ▼
┌───────────────────────────────┐   ┌─────────────────────────────────────────┐
│ OPENCODE GO ($10/mo Shared)   │   │ OPENCODE GO ($10/mo Shared)             │
│ Implementation Workers        │   │ Independent Read-Only Inspector         │
│                               │   │                                         │
│ • `worker-fast` (75% tasks):  │   │ • `reviewer` (100% changes):            │
│   `deepseek-v4.1-flash-1017`  │   │   `kimi-k3.1-pro` ($60/mo, ~588 req/5h) │
│   ($100/mo, ~43,300 req/5h)   │   │   Fallback: `step-5` (~1,700 req/5h)    │
│                               │   │                                         │
│ • `worker-pro` (25% / fixes): │   │ Hard Sanctions (`permissions` deny):    │
│   `glm-5.3`                   │   │   - `edit: * -> deny`                   │
│   ($200/mo, ~2,640 req/5h)    │   │   - `shell: * -> deny` (except read-    │
│                               │   │     only `git diff/status/log/openspec`)│
└───────────────┬───────────────┘   └────────────────────┬────────────────────┘
                │                                        │
                └──────────────► Shared Local ◄──────────┘
                         OpenCode Background Server
                       (Port 49374 -> `opencode pair`
                        Live Web UI & Mobile Tunnel)
```

---

## 2. Quota & Cost Guardrails

### A. OpenCode Go Shared Pool Rules
All paid models on OpenCode Go draw from **one shared percentage pool**:
- **5-Hour Rolling Window:** Caps at **20%** of monthly allowance.
- **Weekly Window:** Caps at **50%** of monthly allowance (resets Monday `00:00 UTC` / `07:00 ICT`).
- **Monthly Window:** **100%** of monthly allowance.

**Why `$15/mo` tier models are banned from automation:**
Models at the top of the OpenCode Go table (`kimi-k3`, `gemini-4-argon`, `qwen3.8-max`, `grok-4.7`, `glm-5.4`) only grant `$15/mo` total (`$3` per 5 hours) at high token rates. A single multi-file agent loop can burn `$1.50` (= 50% of the 5-hour cap) and lock out the entire Go subscription. By contrast:
- `deepseek-v4.1-flash-1017` has a **$100/mo** cap (`$20` per 5 hours) + ultra-low token cost (~43,300 requests / 5h).
- `glm-5.3` has a **$200/mo** cap (`$40` per 5 hours) — 20x subsidized relative to the $10 subscription.
- `kimi-k3.1-pro` has a **$60/mo** cap (`$12` per 5 hours) and is called **only once or twice per change** after local tests already pass.

### B. Session Reuse (`-s <sessionID>`) for OpenCode Prompt Caching
OpenCode Go routes prompt caching via session headers.
- **Within the same `<change-id>`:** Always pass `-s <sessionID>` when running Batch 2..N, answering a `STATUS: QUESTION`, or sending Reviewer feedback back to the Worker. Files already read in that session are billed at **Cached Read** rates (5x–10x cheaper).
- **Across different `<change-id>` items:** Start a **fresh** session (omit `-s`) so stale context from an archived change never pollutes or inflates the next change.
- **Escalation from `worker-fast` to `worker-pro`:** Start a new `worker-pro` session (or pass concise Reviewer findings + changed file list) so `GLM-5.3` starts with clean, focused context.

### C. Claude Pro ($20) 5-Minute Prompt Cache Protection
Anthropic's prompt cache TTL defaults to **5 minutes**. If an `opencode run` subprocess takes >5 minutes, the next turn in a long Claude Code conversation re-processes the entire chat history as uncached input tokens.
- **Mitigation 1 (Thin Context):** Redirect all `opencode run` stdout to `/tmp/opsx-<project>/` and read only the compact digest from `scripts/opsx-helper.mjs` (<45 lines). Keep Claude's total context under ~15K tokens.
- **Mitigation 2 (Batch Cap):** `/opsx-autopilot` processes **at most 4 changes per invocation** by default, then pauses and prompts the developer to run `/clear` before launching the next batch.

---

## 3. Inter-Agent Protocols

### A. Non-Interactive Question Handshake (`STATUS: QUESTION`)
In headless `opencode run`, interactive `question` tool calls either fail or auto-reject. Therefore, `question` is explicitly set to `deny` in agent frontmatter, and Workers use a structured text interrupt:

```text
STATUS: QUESTION
Context: <file:line and OpenSpec scenario>
Question: <exact decision required>
Options:
- Option A: <approach + trade-off>
- Option B: <approach + trade-off>
```

### B. `design.md` Clarification Synchronization (Preventing Reviewer False-Fails)
Because `reviewer` runs in a completely separate session from the Worker, oral decisions made inside the Worker's session are invisible to `reviewer`.
**Rule:** Whenever Sonnet High (or the `architect` Opus subagent) answers a `STATUS: QUESTION` that resolves an ambiguity or edge case not explicitly written in `specs/` or `design.md`, Sonnet MUST append a bullet under `## Clarifications` in `openspec/changes/<change-id>/design.md` **before** resuming the Worker. When `openspec archive` runs at the end, these clarifications remain permanently documented with the archived change.

### C. 3-Round Review & Escalation Ladder
1. **Local Deterministic Gate ($0 LLM tokens):** `openspec validate <change-id> --strict` + `typecheck` + `lint` + `test`. Reviewer is NEVER called while local checks are red.
2. **Review Round 1 (`reviewer` -> `VERDICT: FAIL`):** Send exact blocking issues (`file:line` + scenario) back to the active Worker session (`-s <sessionID>`).
3. **Review Round 2 (`reviewer` -> `VERDICT: FAIL`):** Escalate implementation to `worker-pro` (`GLM-5.3`) with the Reviewer's blocking findings.
4. **Review Round 3 (`reviewer` -> `VERDICT: FAIL`):** Invoke `.claude/agents/architect.md` (**Opus**) to inspect the contested code and spec, make an authoritative ruling, apply the minimal fix (either via `worker-pro` or directly), re-verify tests, and re-run `reviewer` (or pause for human inspection if specs themselves are contradictory).
