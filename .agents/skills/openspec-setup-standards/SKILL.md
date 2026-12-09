---
name: openspec-setup-standards
description: Inspect a project's stack, components and domain with the owner, suggest project-specific engineering standards beyond openspec/standards.md (S1–S10), write openspec/project-standards.md (PS1…) with **Confirmed:** YYYY-MM-DD, and verify with openspec/scripts/gate.py standards. Run once right after installing the kit (before the first change is approved) or whenever the project adds a new stack, component or domain capability. Use when gate.py or board.py says project-standards.md is DRAFT, or when the user says "setup standards", "project standards", "tiêu chuẩn dự án", "gợi ý tiêu chuẩn".
---

# Set up project-specific engineering standards

Every project installed with **openspec-workflow-kit** already inherits the universal baseline in `openspec/standards.md` (`S1`–`S10`: UI/API design, coding, database & data semantics, system design, security, testing determinism, error handling & observability, performance & resource safety, configuration & dependencies, backward compatibility & rollout).

Your job in this skill is **not** to repeat `S1`–`S10`. It is to inspect **this specific repository**, ask the owner only what the code cannot tell you, recommend concrete **stack, architecture and domain standards** (`PS1`, `PS2`, …) that fit this project, and—once the owner confirms—write `openspec/project-standards.md` so `python3 openspec/scripts/gate.py standards` prints `GATE PASS`.

`gate.py` blocks `**Approved:**` and `verify-spec` on any change until `openspec/project-standards.md` is confirmed.

## 0. Where to commit

- **Initial project setup (preferred):** run right after `install.py` and editing `openspec/workflow.toml`. Commit `openspec/project-standards.md`, bring it into both the base branch (through a pull request if protected) and the merge branch, and run `git switch --detach` after pushing so neither branch stays locked in a worktree.
- **On a spec-only change branch (when starting the first change or revising standards for a new capability):** make sure `git status --short` is empty, switch to `change/NNNN-<name>`, pull first (`git fetch origin && git pull --ff-only origin change/NNNN-<name>`, skip only if not on `origin` yet; cannot fast-forward → stop and tell the owner), update `openspec/project-standards.md`, run `gate.py standards`, commit, push, and run `gate.py sync <name>` (`GATE PASS`, which also runs `git switch --detach` to release the branch). `gate.py verify-spec` allows `openspec/project-standards.md` on a spec-only branch; coders may never edit it after `**Approved:**`.

## 1. Inspect the repository first

Do not ask the owner questions the repository already answers. Read:

1. `python3 openspec/scripts/gate.py info`: project name, owner, branches, components and their `check` commands.
2. `openspec/standards.md` (`S1`–`S10`), `openspec/workflow.toml`, `AGENTS.md`, `openspec/lessons.md`, and the current `openspec/project-standards.md`.
3. Each component's manifests, linters and folder structure (check whichever exist):
   - **Flutter / Dart:** `pubspec.yaml`, `analysis_options.yaml`, `lib/` layout (state management, router, API client, theme/l10n, storage).
   - **PHP / Laravel:** `composer.json`, `phpstan.neon*` / `pint.json`, `app/` layout (FormRequests, Actions/Services, Resources, Policies, Models, Jobs), `database/migrations/`.
   - **JS / TS / Web / Node:** `package.json`, `tsconfig.json`, `eslint*` / `biome.json`, framework (`next.config.*`, `vite.config.*`, `nestjs`), schema validators (`zod`, `valibot`), ORM (`prisma`, `drizzle`).
   - **Python:** `pyproject.toml`, `ruff.toml` / `mypy.ini`, framework (`fastapi`, `django`, `flask`, CLI), ORM/migrations (`sqlalchemy`, `alembic`), async vs sync workers.
   - **Rust / Go / Other:** `Cargo.toml`, `go.mod`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/`.

Note what is already enforced by tools vs what agents must follow by convention.

## 2. Select candidate rules from the suggestion catalog

Propose **only** rules that earn their keep in this project, without duplicating `S1`–`S10`. Use the two catalogs below to spot what fits.

### A. Stack & architecture catalog (auto-suggest from detected components)

| Stack | High-value project standards (`PS<n>`) to consider |
|---|---|
| **Flutter / Dart** | Pin the component's one state-management & DI pattern (do not mix two); check `context.mounted` after every `await` before touching `BuildContext`/navigation; render variable-length lists with `.builder` / slivers; test widgets under enlarged `TextScaler` and narrow widths; wrap secure storage / platform channels behind typed interfaces for deterministic widget tests; enforce strict `analysis_options.yaml`. |
| **Laravel / PHP** | Validate every endpoint through a `FormRequest` (never inline controller parsing for non-trivial routes); shape responses with `JsonResource` / typed DTOs; explicit `$fillable` on every Eloquent model (`Model::unguard()` forbidden) and `Model::preventLazyLoading(!app()->isProduction())`; authorize via Policies/Gates; use `RateLimiter::attempt` / `Cache::lock` for atomic limits; pin Larastan/PHPStan level in `workflow.toml` when installed. |
| **TypeScript / React / Next.js / Node** | `tsconfig` `strict: true` (no `any` or `@ts-ignore` without a cited reason); validate every external boundary (route params, JSON body, Server Action input, env vars) with a runtime schema (`zod`/`valibot`); keep server secrets in `server-only` modules; verify auth & authorization inside every Server Action/API route (never rely on middleware or hidden UI alone); wrap async trees in explicit loading + error boundaries. |
| **Python (FastAPI / Django / Services)** | Full type annotations checked by `mypy`/`pyright` and linted by `ruff`; strict Pydantic v2 models at API/config boundaries; never call blocking synchronous I/O (requests, file I/O, sync ORM, heavy CPU) directly inside `async def` endpoints; explicit session/transaction scope per unit of work; reversible migrations only. |
| **Database engine** | **PostgreSQL:** `TIMESTAMPTZ` for all timestamps, `BIGINT` minor units or `NUMERIC(p,s)` for money, `CREATE INDEX CONCURRENTLY` on existing large tables, explicit `lock_timeout` / `statement_timeout` on migrations. **MySQL:** `utf8mb4`, `InnoDB`, explicit UTC datetime handling, online DDL check for large tables. **SQLite:** enable `WAL`, `busy_timeout`, and `PRAGMA foreign_keys = ON` on every connection. |

### B. Domain & product catalog (suggest from domain signals + confirm with the owner)

| Domain module | Suggest when… | Rules (`PS<n>`) to propose when active |
|---|---|---|
| **Multi-tenancy (B2B / Workspaces)** | Users belong to organizations, workspaces, shops or teams | Every tenant-owned table, index, query, cache key, queue job and storage path carries `tenant_id` (or Postgres RLS); every change touching tenant data includes an `auto` negative `TCxx` proving user in Tenant A cannot read/mutate Tenant B's record (`403`/`404`). |
| **Payments, Billing, Wallets & Ledger** | Subscriptions, checkouts, credits, payouts, orders or invoices exist | Balances and credits change only through immutable append-only ledger rows inside a DB transaction; store integer minor units + ISO-4217 currency code; verify payment webhook signatures + replay timestamps; require `Idempotency-Key` on every charge, refund or payout; record an immutable audit trail. |
| **AI / LLM & Agent Features** | Calls to OpenAI, Anthropic, Gemini, local models or embeddings exist | Keep untrusted user/document content strictly separated from system instructions (prompt-injection boundary; never allow model output to trigger unvalidated tool/DB actions); validate structured model outputs against a strict schema; enforce per-request and per-user token/cost caps and provider timeouts; degrade or retry cleanly on `429`/`5xx`; strip secrets and unconsented PII before outbound prompts. |
| **Mobile App & Store Compliance** | Ships to Apple App Store or Google Play | Define offline/cache behaviour and sync conflict policy; store tokens only in iOS Keychain / Android Keystore; allowlist deep-link / universal-link routes and parameters; request OS permissions in context with graceful denial UI; provide an in-app account deletion flow whenever in-app account creation exists (mandatory store policy). |
| **Background Jobs, Queues & Cron** | Workers, queues or scheduled tasks exist | Every job is idempotent on retry and receives record IDs (never large mutable model snapshots); declare explicit `timeout`, `tries` and `backoff`; guard scheduled cron tasks with a distributed/atomic lock so multi-instance deploys never run them twice; define dead-letter / permanent-failure alerting. |
| **Internationalization (i18n / l10n)** | App serves more than one language (now or planned) or uses locale files | No hardcoded user-facing strings in UI components or server user messages—route every string through translation catalogs; use proper plural/placeholder rules; format dates, numbers and currencies per user locale at the presentation boundary only. |
| **Media, Uploads & File Processing** | Users upload images, audio, video, PDFs or CSV imports | Enforce byte-size, magic-byte MIME and image pixel-dimension caps (guard against decompression bombs); process transcoding/parsing/imports asynchronously off HTTP request workers with memory and time budgets; serve private user files only via short-lived signed URLs or authorized streaming. |
| **Realtime & High-Concurrency** | WebSockets, SSE, live collaboration, chat or high-RPS endpoints | Authenticate socket handshakes and re-check permissions on channel subscription and token expiry; cap payload size and message rate per connection; implement jittered client reconnect + missed-event catch-up on resume. |
| **Public Web, Accessibility, SEO & Privacy** | Public marketing/content pages, EU/VN regulated personal data (GDPR/PDPA) | Meet WCAG 2.1 AA contrast, keyboard navigation and semantic landmarks; set canonical metadata/OpenGraph and asset budgets on public pages; document PII retention windows and support user data export/erasure across DB, backups/logs policy and third-party processors. |

## 3. Present recommendations & ask the owner

Present a concise summary in the owner's language:

1. **Detected project profile:** components, frameworks, database, linters/checks currently in `openspec/workflow.toml`.
2. **Recommended stack & architecture rules (`PS1`…):** 3–8 sharp, verifiable rules tailored to the repo's actual stack and conventions, explaining *why* in one phrase each.
3. **Recommended domain modules (`PS…`) + 2–5 targeted questions:** which domain modules clearly apply, which clearly do *not* apply, and brief questions for anything ambiguous (e.g. *"Will this app be multi-language (i18n) from v1?"*, *"Are balances/payments or AI API calls planned?"*).
4. **Suggested automated check upgrades (optional):** any static analyzer, formatter or `[hygiene] extra_*` pattern worth adding to `openspec/workflow.toml` (for example PHPStan/Larastan, `mypy`, `tsc --noEmit`, forbidding raw `env()` outside `config/` in Laravel, forbidding hardcoded secrets files).

Wait for the owner's answers and iterate until the owner explicitly confirms every rule. **Never write `**Confirmed:**` before the owner agrees.**

## 4. Write `openspec/project-standards.md` and run the gate

Write `openspec/project-standards.md` in English (matching all workflow documents), keeping the four required sections:

```markdown
# Project standards: <Project>

> Project-owned: the kit installer never overwrites this file.
> Universal baseline standards (`S1`–`S10`) live in [`standards.md`](standards.md); review lessons (`L1`…) live in [`lessons.md`](lessons.md).

## Project profile

- **Components & stack:** …
- **Deployment & clients:** …
- **Active domain traits:** … (and explicitly note non-applicable ones, e.g. "Single-tenant; no payments in scope")

## Stack & architecture standards

- **PS1.** …
- **PS2.** …

## Domain & product standards

- **PS3.** …
- **PS4.** …
- *Not applicable:* … (one line listing modules intentionally omitted so agents do not over-engineer)

## Custom automated checks

- … (or `- None beyond openspec/workflow.toml.`)

**Confirmed:** YYYY-MM-DD
```

Rules (`gate.py standards` checks them):

- All four `## ` headings above must exist (`Project profile`, `Stack & architecture standards`, `Domain & product standards`, `Custom automated checks`).
- Remove the `**Status:** DRAFT` line and leave no `{{...}}` template placeholders.
- Number project rules sequentially `- **PS1.** …`, `- **PS2.** …` from `1` without gaps or duplicates (at least `PS1`).
- End with `**Confirmed:** YYYY-MM-DD` (today's date, once the owner confirmed).
- If the owner also agreed to add a linter or `[hygiene]` pattern to `openspec/workflow.toml`, update `openspec/workflow.toml` only during initial setup (never on a spec-only change branch, where `verify-spec` allows only the change folder and `openspec/project-standards.md`).

Verify with the gate:

```bash
python3 openspec/scripts/gate.py standards     # must print GATE PASS
python3 openspec/scripts/gate.py info          # shows confirmed project standards and PS count
```

Then commit and push according to section 0 (into both branches during initial setup, or commit + push + `gate.py sync <name>` if on a spec-only change branch).
