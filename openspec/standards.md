# Engineering standards (baseline for every project)

> Installed by **openspec-workflow-kit** (kit-owned: re-installing the kit updates this file).
> Project-specific stack and domain rules belong in [`project-standards.md`](project-standards.md) (`PS1`, `PS2`, …), never here.
> Review lessons learned from past bugs live in [`lessons.md`](lessons.md) (`L1`, `L2`, …).

Every Designer, Coder and Reviewer reads this file together with [`project-standards.md`](project-standards.md) and [`lessons.md`](lessons.md):

- **Designer** (`openspec-propose`, `openspec-analyze-change`): shapes `specs/` and `design.md` around `S1`–`S10` and `PS1`…; flags any trade-off or deliberate exception in `analysis.md` for the owner to confirm; turns boundary, failure and security rules into black-box rows in `test-cases.md` and shell assertions in `checks.txt`.
- **Coder** (`openspec-apply-change`, `coder-verify-change`): follows `S1`–`S10` and `PS1`… in every ticket and checks the diff against them during self-review. Never edits this file or `project-standards.md`.
- **Reviewer** (`review-change`): checks every touched file against `S1`–`S10` and `PS1`…. A broken safety, data-integrity, compatibility or contract rule is **[Blocking]** unless an explicit exception was confirmed by the owner in `analysis.md` or `project-standards.md`.

---

## S1. Design: UI/UX & API Contract

- **Complete UI states:** every data-driven screen, modal or component explicitly handles `loading`, `empty`, `error` (with a clear message and a retry or recovery action) and, on mobile or unstable networks, `offline` / timeout states. Mutating buttons disable or guard against double-submission while a request is in flight.
- **Layout & accessibility baseline:** interactive elements have accessible labels, keyboard/focus reachability on web/desktop, and adequate touch targets on mobile; text and layouts handle small screens, rotation and enlarged OS font scaling without clipping, overlap or uncaught overflow.
- **Consistent API contracts:** use predictable resource/action naming and standard HTTP status codes (`200`/`201`/`202`/`204`, `400`/`422`, `401`, `403`, `404`, `405`, `409`, `429`, `5xx`). Every error response—including framework-generated `404`, `405`, `422` and `500` (`L2`)—uses the component's uniform machine-readable error envelope (stable error code, safe message, per-field validation details) rather than HTML or ad-hoc strings.
- **Single validation contract:** every input's limits (type, length, range, format, allowed values) are stated in the spec and enforced identically across entry points; client validation helps UX but is never stricter than server validation (`L9`, `L10`).

## S2. Coding

- **Clear layering:** keep transport and presentation layers (HTTP controllers, CLI handlers, UI widgets/views) thin—parse/bind input, delegate to domain/service logic, map output. Business rules do not live inside views, raw SQL strings in controllers, or route closures.
- **No guessed APIs or scope creep:** look up framework, SDK and package APIs in the installed source and locked version docs (`L4`); match existing project idioms and naming; add no field, flag, endpoint or behaviour outside the approved spec (`L1`).
- **Types & null-safety:** use explicit parameter and return types; avoid untyped escapes (`any`, `dynamic`, raw `dict`/`array` payloads across module boundaries where typed models/DTOs exist) and avoid unchecked force-unwraps without a prior guard.
- **Clean tree:** leave no dead code, commented-out blocks, `TODO` placeholders in finished tickets, or debug output (`console.log`, `print`, `debugPrint`, `dd`, `dump`, `dbg!`).

## S3. Database & Data Semantics

- **Schema, keys & indexes:** follow the repository's naming convention consistently; enforce relational integrity with foreign keys and explicit `ON DELETE` rules; back every foreign key and every column or tuple used in `WHERE`, `JOIN` or `ORDER BY` with an appropriate index; eliminate N+1 query loops via eager loading or batched queries.
- **Transactions & concurrency:** wrap multi-step writes that must succeed or fail together in a single database transaction. Guard balance updates, counters, quotas, inventory and single-use tokens against concurrent races with atomic conditional `UPDATE`s, unique constraints, `SELECT … FOR UPDATE` row locks, or atomic locks (`L11`).
- **Time, money & text:** store and exchange all timestamps in **UTC (ISO-8601)** (`TIMESTAMPTZ` or explicit UTC), converting to local timezones only at display boundaries. Never represent money, balances or exact decimal quantities with binary floating point (`float`/`double`); use integer minor units (with explicit currency) or fixed-precision `DECIMAL`/`NUMERIC`. Use UTF-8 end-to-end and trim/normalize identifiers (emails, usernames, codes) consistently before lookup and uniqueness checks.
- **Deletion & pagination:** define explicitly whether deletions are hard or soft; when soft-deleting, specify how default queries, cascading relations and `UNIQUE` indexes treat deleted rows. Paginate list queries with an enforced upper limit (prefer keyset/cursor pagination where tables grow large; avoid unbounded `SELECT`s and deep `OFFSET` scans).

## S4. System Design

- **Guarded external calls:** every call over a network or process boundary (third-party HTTP APIs, microservices, webhooks, mail/SMS, object storage, AI/LLM APIs, child processes) sets explicit connect and read **timeouts**. Retries use bounded attempts with exponential backoff and jitter, only on transient failures, and only when the operation is idempotent or carries an idempotency key.
- **Partial failure & idempotency:** state-changing workflows, webhook receivers and retried client actions must be idempotent or safely resumable if a crash or timeout happens halfway (e.g. DB committed before an external call, or external side effect succeeded before local state updated).
- **Authoritative state & caching:** identify one source of truth for every piece of state; any cache (in-memory, Redis, CDN, local device cache) defines its TTL, key scoping (including user/tenant version where relevant) and exact invalidation path on write. Non-critical secondary dependencies degrade gracefully without taking down core flows.

## S5. Security Baseline

- **Deny-by-default AuthN & AuthZ:** enforce authentication and authorization on the server for every protected route, action and query. Scope data lookups by the authenticated principal/tenant to prevent IDOR (never fetch by raw record ID alone when ownership applies).
- **Injection, mass-assignment & output escaping:** validate and allowlist inputs on the server (explicit `$fillable`/DTO fields; never bind raw request payloads directly to ORM models). Use parameterized queries exclusively—never concatenate untrusted strings into SQL, shell commands, file paths or eval/template engines. Escape untrusted strings before rendering into HTML, Markdown or logs (`L6`).
- **Secrets, tokens & cryptography:** never commit `.env` files, private keys, API keys, signing certificates or real credentials; never ship server secrets in mobile/web client bundles or URL query parameters. Store session/auth tokens in OS secure storage on devices or `HttpOnly` + `Secure` + `SameSite` cookies on web. Use vetted standard crypto libraries and keep failure paths indistinguishable in message and timing where enumeration matters (`L3`).
- **Uploads, headers & abuse limits:** validate file uploads by byte size, extension allowlist and actual MIME/magic bytes; store user uploads outside executable paths with generated filenames. Protect state-changing browser routes against CSRF, configure restrictive CORS, and enforce atomic rate limits on login, password reset, OTP, upload and expensive endpoints (`L11`).

## S6. Testing Quality & Determinism

- **Behavioural assertions:** tests assert literal spec values (`L8`), error contracts (`L2`) and both sides of every boundary (`L10`: last valid and first rejected value). A test that executes code without asserting the outcome—or mirrors the implementation's constant back to itself—is invalid.
- **Mock only external boundaries:** mock or fake third-party HTTP services, payment/mail/SMS gateways, OS hardware, randomness and the clock. Never mock the database query, validator, authorization check or domain unit whose behaviour the test exists to prove, when an in-process or test-database run can execute it for real.
- **Deterministic & isolated:** automated tests make no live external network calls, never rely on wall-clock `sleep` races (inject/freeze time or await deterministic events), never depend on test execution order or shared mutable state, and never hardcode assumed auto-increment IDs (`id = 1`).

## S7. Error Handling & Observability

- **No silent failures:** never swallow exceptions or error returns with empty `catch` blocks, ignored futures/promises, or silent fallback `null`/`false` values unless the spec explicitly defines that fallback and logs or surfaces the degraded state.
- **Safe outward, rich inward:** outward responses expose stable error codes and safe user-facing messages—never stack traces, SQL errors, internal filesystem paths or upstream secrets. Internal logs record structured context (`request_id` / correlation ID, actor/resource IDs, operation, failure cause) so production failures can be diagnosed and matched to a single request (`L7`).
- **Redaction:** automatically omit or mask passwords, bearer tokens, cookies, API keys, payment details and sensitive personal data from logs, crash reports and analytics payloads.

## S8. Performance & Resource Safety

- **Bounded inputs, memory & loops:** enforce maximum sizes on request bodies, batch arrays, query limits and in-memory buffers; stream or chunk large files and datasets instead of loading whole payloads into RAM; bound every polling or retry loop with a maximum attempt count and deadline.
- **Deterministic cleanup:** close or dispose every file handle, stream, HTTP client, DB cursor, timer, event listener and UI controller on all exit paths (`finally`, `with`/`using`, `dispose`).
- **Non-blocking execution:** never run synchronous blocking I/O or heavy CPU work directly on a mobile/desktop UI thread or a single-threaded async event loop.

## S9. Configuration, Environment & Dependencies

- **Fail-fast configuration:** never hardcode environment-specific URLs, hosts, ports, buckets, feature toggles or credentials in code. Every new configuration variable is documented in `.env.example` (or the component's config template) with a safe placeholder, and missing or malformed required configuration fails fast at process startup with a clear error message.
- **Dependency discipline:** the coder never adds, removes or upgrades packages or lockfiles unless an approved ticket explicitly calls for it. In Step 2 (`analysis.md`), the designer justifies any new dependency against stdlib/existing packages, checks license compatibility (no viral copyleft in proprietary apps), verifies active maintenance and target-platform support, and pins versions via the lockfile.

## S10. Backward Compatibility & Rollout Safety

- **Client–server compatibility across independent releases:** because change branches start from the base branch and release independently, server changes must remain compatible with already-deployed mobile and web clients (add new response/request fields as optional with safe defaults; never rename, remove or tighten an active field in one release without a versioned contract or multi-step deprecation).
- **Expand → Migrate → Contract for schemas:** database and storage migrations must keep the currently running release functional if the new code deployment rolls back (add nullable/defaulted columns or new tables first; backfill safely in batches without long table locks; drop old columns only in a later change once no running code reads them) and must have a tested rollback or recovery path.
- **Operational kill-switch:** for high-risk changes (`Risk >= 7`: external integrations, new billing paths, heavy background pipelines, auth/permission shifts), consider a configuration toggle or feature flag so the owner can disable the new path immediately without an emergency redeploy.
