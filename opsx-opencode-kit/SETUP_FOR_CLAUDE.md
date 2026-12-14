# Installation & Adaptation Playbook for Claude Code (VS Code)

You are configuring this repository to execute **OpenSpec** changes using a multi-agent pipeline:
- **Claude Code (You — Sonnet High)** acts as the Lead Orchestrator and Spec Q&A Responder.
- **Claude Subagent (`architect` — Opus)** acts as a read-only Principal Architect for rare Round-3 deadlocks or cross-module design ambiguities.
- **OpenCode Go CLI (`opencode run`)** provides two implementation tiers (`worker-fast`, `worker-pro`) and an independent read-only inspector (`reviewer`).

Follow every step below **in strict sequence**. Do NOT blindly overwrite existing repository configurations—inspect and merge carefully.

---

## Phase 1: Repository & Environment Discovery

Before writing any files, inspect the workspace and environment:

1. **Verify OpenCode CLI v2 & Live Model IDs:**
   - Run `opencode --version` via Bash. Confirm it is OpenCode v2 (`2.x`). If OpenCode v1 (`1.x` from the deprecated `opencode-ai` package) or missing, stop and instruct the user to run `npm install -g @opencode/cli@latest` and authenticate with `/connect`.
   - Run `opencode models opencode-go` via Bash to retrieve the exact model IDs enabled on the user's OpenCode Go account.
   - Map the three required roles to the exact IDs returned by `opencode models opencode-go`:
     - **`worker-fast` target:** `opencode-go/deepseek-v4.1-flash-1017` (or newer `deepseek-v4.1-flash*` ID if updated).
       - *If missing from output:* Warn the user that `DeepSeek V4.1 Flash` requires setting **Regions -> Global** in `https://opencode.ai/console` -> `Settings -> Privacy`. Temporarily fall back to `opencode-go/hy4-flash` or `opencode-go/mimo-v2.6-flash` only if the user confirms, or pause while they enable `Global`.
     - **`worker-pro` target:** `opencode-go/glm-5.3` (fallback: `opencode-go/step-5` or `opencode-go/qwen3.7-plus` — NEVER pick `$15` monthly-limit models like `glm-5.4`, `kimi-k3`, `qwen3.8-max`, or `gemini-4-argon`).
     - **`reviewer` target:** `opencode-go/kimi-k3.1-pro` (fallback: `opencode-go/step-5`). Ensure `reviewer` uses a different model family from `worker-fast` and `worker-pro`.

2. **Verify OpenSpec CLI & Directory Structure:**
   - Run `openspec --version` and `openspec list` (or inspect `openspec/`).
   - Note the active changes under `openspec/changes/` and baseline specs under `openspec/specs/`.

3. **Detect Deterministic Build / Typecheck / Lint / Test Commands:**
   - Inspect `package.json`, `pnpm-lock.yaml`, `bun.lockb`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `Makefile`, or CI workflows (`.github/workflows/*`).
   - Identify the exact fast, non-interactive commands for:
     - `TYPECHECK_CMD` (e.g., `pnpm typecheck` or `pnpm tsc --noEmit`)
     - `LINT_CMD` (e.g., `pnpm lint`)
     - `TEST_CMD` (e.g., `pnpm test --run` or `pnpm vitest run` — MUST be single-run, NEVER watch mode!)
   - **Critical Watch-Mode Check:** Ensure `TEST_CMD` exits automatically (e.g., `vitest run`, `CI=true npm test`, `pytest`, `cargo test`) so headless workers never hang on interactive watch prompts.

4. **Check Existing Agent/Config Files & Git Tracking Preference:**
   - Check if any of these already exist: `opencode.json`, `opencode.jsonc`, `AGENTS.md`, `CLAUDE.md`, `.opencode/`, `.claude/`, `scripts/opsx-helper.mjs`.
   - Ask the user ONE concise question before writing files (unless already specified):
     > "Dự án Open-source này bạn muốn **commit** bộ cấu hình điều phối (`opencode.jsonc`, `.opencode/`, `.claude/`, `scripts/opsx-helper.mjs`) vào Git của repo luôn, hay ẩn cục bộ trong `.git/info/exclude` để không đẩy lên public repo?"
   - *(Note: Whichever option the user chooses, ensure `git status` is completely clean of untracked config files before running the Reviewer, either by committing them or adding them to `.git/info/exclude`).*

---

## Phase 2: Adapt & Install the Kit Files

Read each template from `templates/` inside this kit directory, customize the project-specific placeholders, and write them into the repository root:

1. **`scripts/opsx-helper.mjs`**
   - Copy from `templates/scripts/opsx-helper.mjs`.
   - Make executable (`chmod +x scripts/opsx-helper.mjs`).
   - Verify Node.js runs it cleanly: `node scripts/opsx-helper.mjs paths`.

2. **`opencode.jsonc`**
   - Start from `templates/opencode.jsonc`.
   - If the repository already has an `opencode.json` or `opencode.jsonc`, merge `instructions` and `permissions` carefully.
   - Remember OpenCode v2 permission precedence: **rules are evaluated top-to-bottom and the LAST matching rule wins**.
   - Keep general `"shell": "allow"` before specific `"deny"` rules (`git push *`, `git reset --hard *`, `rm -rf *`, etc.), and keep `*.env.example` `"allow"` AFTER `*.env*` `"deny"`.

3. **`AGENTS.md`**
   - If `AGENTS.md` already exists, merge the **OpenSpec Execution & Verification Rules** section from `templates/AGENTS.md` into it without deleting existing project rules.
   - Fill in the exact detected `TYPECHECK_CMD`, `LINT_CMD`, and `TEST_CMD` so every OpenCode agent knows the exact verification commands.

4. **`.opencode/agents/worker-fast.md`, `worker-pro.md`, and `reviewer.md`**
   - Copy from `templates/.opencode/agents/`.
   - Replace the `model:` frontmatter values with the **exact verified model IDs** from Phase 1 (`opencode models opencode-go`).
   - Inject the exact `TYPECHECK_CMD`, `LINT_CMD`, and `TEST_CMD` into `worker-fast.md` and `worker-pro.md`.
   - Double-check `reviewer.md` permissions: `edit` MUST be `deny`, `question` MUST be `deny`, and `shell` MUST deny `*` first, then explicitly `allow` only read-only inspection commands (`git diff *`, `git status *`, `git log *`, `git show *`, `openspec *`).

5. **`.claude/agents/architect.md`, `.claude/commands/opsx-autopilot.md`, and `.claude/commands/opsx-status.md`**
   - Copy from `templates/.claude/`.
   - In `.claude/commands/opsx-autopilot.md`, replace `{{VERIFY_COMMAND}}` with the chained single-run verification command for this repo (for example: `pnpm typecheck && pnpm lint && pnpm vitest run`).
   - If `.claude/` already contains other commands or agents (such as OpenSpec's built-in `/opsx:*` commands), preserve all existing files untouched.

---

## Phase 3: Post-Install Verification (Mandatory Smoke Checks)

Run these verification checks via Bash before reporting completion to the user:

1. **Validate OpenCode Config & Agent Discovery:**
   ```bash
   opencode debug config
   opencode debug agents
   ```
   Confirm `worker-fast`, `worker-pro`, and `reviewer` appear in `opencode debug agents` without schema errors.

2. **Validate Helper Script & Log Directory:**
   ```bash
   node scripts/opsx-helper.mjs init
   node scripts/opsx-helper.mjs log "setup" "READY" "Pipeline configured and verified"
   ```

3. **Verify Anthropic Native Session Safety:**
   Check `env | grep -i anthropic || true` (do NOT print secret values—only variable names, e.g., `env | cut -d= -f1 | grep -iE 'ANTHROPIC|OPENCODE' || true`) to confirm `ANTHROPIC_BASE_URL` is NOT pointing to OpenCode, ensuring Claude Code remains on the native Claude Pro account.

4. **Report Summary to User:**
   Present a concise checklist in Vietnamese showing:
   - Exact OpenCode Go model IDs bound to `worker-fast`, `worker-pro`, and `reviewer`.
   - Exact deterministic verification command configured (`{{VERIFY_COMMAND}}`).
   - Exact temp log path printed by `node scripts/opsx-helper.mjs paths`.
   - How to start monitoring (`node scripts/opsx-helper.mjs watch` + `opencode pair`) and launch `/opsx-autopilot`.
