<!--
  AGENTS.md — project instructions for coding agents (Claude Code loads this via @AGENTS.md in CLAUDE.md).
  Keep it accurate: when tooling, scripts, or conventions change, update this file in the same change.
-->

# OpenPlany

Open-source multi-team project management, OpenSpec control tower, and milestone forecasting hub. This is a **pnpm + Turborepo monorepo** with a NestJS API, a React/Vite web app, and shared packages.

## 1. Project Overview

### Tech stack

| Area                | Choice                                                                                  | Installed version            |
| ------------------- | --------------------------------------------------------------------------------------- | ---------------------------- |
| Runtime             | Node.js LTS (`.nvmrc`)                                                                  | 24                           |
| Package manager     | pnpm workspaces (`nodeLinker: hoisted`)                                                 | 12.6.0                       |
| Build/orchestration | Turborepo                                                                               | 2.x                          |
| Language            | TypeScript (strict)                                                                     | 6.x (apps), 5.x (`@repo/ui`) |
| Backend             | NestJS + Express, class-validator/class-transformer                                     | 12.x                         |
| Database            | PostgreSQL + TypeORM (`@nestjs/typeorm`, `pg`)                                          | 17 / 1.x                     |
| Cache               | Redis (container only — no Nest client yet)                                             | 8                            |
| Config              | `@nestjs/config` (dotenv) + class-validator env validation                              | —                            |
| Frontend            | React + Vite + Mantine UI + react-router                                                | 19 / 8 / 9 / 8               |
| Server state        | TanStack Query (`@tanstack/react-query`)                                                | 5                            |
| Auth                | Opaque session cookie (and Personal Access Tokens for MCP/CLI), argon2id via `node:crypto` (Node 24+), `helmet`, `cookie-parser` | — |
| i18n                | i18next (API core), react-i18next (web)                                                 | 26.x / 17.x                  |
| Testing             | Vitest (API: unit + e2e with Supertest; web/ui: jsdom + React Testing Library)          | 4.x (api/contracts), 5.x (web/ui) |
| Linting             | oxlint (API with `--type-aware`, ui, contracts), ESLint flat config (web)               | —                            |

### Workspace layout

```
OpenPlany/
├── apps/
│   ├── api/          # @repo/api — NestJS backend, port 3000, global prefix /api
│   └── web/          # @repo/web — Vite + React frontend, port 5173 (proxies /api → :3000)
├── packages/
│   ├── ui/           # @repo/ui — shared Mantine components, theme, AppUiProvider
│   ├── contracts/    # @repo/contracts — shared types, permissions, i18n catalog, validation rules
│   ├── mcp/          # @repo/mcp — OpenPlany MCP server & OpenSpec sync tools (planned)
│   └── docs/         # historical specs for features 1–22 (superseded by openspec/)
├── openspec/         # OpenSpec workflow kit (specs, changes, gate.py, board.py, workflow.toml)
├── pnpm-workspace.yaml
├── turbo.json
└── package.json      # root scripts delegate to turbo
```

### Why pnpm

- Strict, content-addressed store: fast installs, little disk usage.
- First-class workspaces and the `workspace:*` protocol for internal packages.
- Pinned via `packageManager` in `package.json` — Corepack/devEngines downloads the right version automatically.

## 2. Universal Rules

> ⚠️ These apply to every change, in every workspace.

- **ALWAYS use `pnpm`.** Never use `npm`, `npx`, or `yarn`. Use `pnpm exec` / `pnpm dlx` instead of `npx`.
- **Internal deps use `workspace:*`.** Example: `"@repo/ui": "workspace:*"`. Never point to a version range or relative path.
- **Apps never import from other apps.** `apps/web` must not import from `apps/api` and vice versa.
- **Shared code lives only in `packages/`.** If two apps need it, move it into a package.
- **Packages never import from `apps/`.**
- **Strict TypeScript, no `any`.** Use `unknown` + narrowing, generics, or typed schemas. No `@ts-ignore`; use `@ts-expect-error` with a reason only as a last resort.
- **Never swallow errors.** Every `catch` must rethrow, map to a typed/HTTP error, or log with context. No empty `catch {}`; no floating promises.
- **Never hardcode secrets.** Read config from environment variables.
- **Don't add a new major dependency without asking first.**

## 3. Commands Reference

### Root (runs across all workspaces through Turborepo)

```bash
pnpm install          # install all workspace deps
pnpm dev              # turbo dev — api (:3000) + web (:5173)
pnpm build            # turbo build (respects ^build dependency order)
pnpm test             # turbo test
pnpm lint             # turbo lint
pnpm typecheck        # turbo typecheck
pnpm format           # prettier --write .
pnpm dup              # jscpd: fails above the duplicated-code threshold in .jscpd.json
pnpm clean            # turbo clean + remove node_modules
```

### Single workspace (`pnpm --filter`)

```bash
pnpm --filter @repo/contracts build   # compile shared contracts dist/
pnpm --filter @repo/contracts test
pnpm --filter @repo/api dev           # nest start --watch
pnpm --filter @repo/api test          # vitest unit tests + coverage
pnpm --filter @repo/api test:watch
pnpm --filter @repo/api test:e2e      # vitest with vitest.config.e2e.ts
pnpm --filter @repo/web dev           # vite
pnpm --filter @repo/web build         # tsc -b && vite build
pnpm --filter @repo/api typecheck     # tsc --noEmit
pnpm --filter @repo/web typecheck
pnpm --filter @repo/web test          # vitest + RTL (jsdom)
pnpm --filter @repo/ui test
pnpm --filter @repo/ui typecheck
```

### Turborepo with filters

```bash
pnpm turbo build --filter=@repo/web             # web + its dependencies
pnpm turbo test --filter=@repo/api
pnpm turbo typecheck --filter=...@repo/ui       # ui and everything that depends on it
pnpm turbo build --filter=[HEAD^1]              # only workspaces changed since last commit
```

### Adding dependencies

```bash
pnpm --filter @repo/web add dayjs               # runtime dep to one workspace
pnpm --filter @repo/api add -D @types/foo       # dev dep
pnpm --filter @repo/web add @repo/ui@workspace:* # internal package
pnpm add -Dw prettier                           # root-level tooling only
```

### Docker

```bash
docker compose up -d postgres redis              # backing services for `pnpm dev`
docker compose up -d --build                     # full stack incl. API (runs migrations on boot)
docker build -f apps/api/Dockerfile -t openplany-api .   # always from the repo root
```

No web Dockerfile yet.

### Database migrations (TypeORM)

The CLI runs against compiled JS (`dist/database/dataSource.js`), so each script builds first.

```bash
pnpm --filter @repo/api migration:generate src/database/migrations/AddIssues  # diff entities → migration
pnpm --filter @repo/api migration:create src/database/migrations/SeedFoo      # empty migration
pnpm --filter @repo/api migration:run
pnpm --filter @repo/api migration:revert
pnpm --filter @repo/api user:create an@openplany.dev "An Nguyen" [--instance-admin]  # dev / admin user; password read from stdin
pnpm --filter @repo/api user:promote an@openplany.dev  # elevate existing user to instance admin
```

## 4. Code Style & Conventions

### Naming

- **Files:** camelCase — `issueService.ts`, `useIssues.ts`.
  - NestJS files keep their role suffix: `issue.controller.ts`, `issue.service.ts`, `createIssue.dto.ts`, `issue.module.ts`.
  - React component files: PascalCase matching the component — `IssueCard.tsx`, `AppButton.tsx`.
- **Classes, components, types, interfaces:** PascalCase. **Variables, functions, hooks:** camelCase (`useIssueFilters`). **Constants:** `UPPER_SNAKE_CASE`.
- Tests sit next to the code: `issue.service.spec.ts`, `IssueCard.test.tsx`. API e2e tests go in `apps/api/test/*.e2e-spec.ts`.

### Imports

- **Across packages:** import by package name — `import { AppButton } from '@repo/ui'`. Never reach into another package's `src/`.
- **Within a package:** relative imports.
- **API is native ESM (`module: nodenext`):** relative imports **must** end in `.js` — `import { AppService } from './app.service.js'`.
- **Web uses `verbatimModuleSyntax`:** use `import type { … }` for type-only imports.

### Exports

- Prefer **named exports**. Avoid `export default` (Vite config files are the exception).
- Each package exposes its public API through `src/index.ts` and `package.json#exports`.

### Frontend

- Functional components + hooks only. No class components.
- Use Mantine components and theme tokens from `@repo/ui`; avoid ad-hoc inline styles. Use CSS Modules (`*.module.css`) for custom styling.
- Web enables `erasableSyntaxOnly`: no `enum`, no `namespace`, no constructor parameter properties. Use `as const` objects or union types.

### Backend

- Constructor injection only: `constructor(private readonly issueService: IssueService) {}`.
- Depend on interfaces/abstract classes for anything swappable (repositories, external clients); bind them with custom providers.
- **DTOs are classes validated with `class-validator`.** A global `ValidationPipe` runs with `whitelist`, `forbidNonWhitelisted`, and `transform` — undeclared fields are rejected.

```ts
export class CreateIssueDto {
  @IsString()
  @Length(1, 200)
  title: string;

  @IsOptional()
  @IsEnum(IssuePriority)
  priority?: IssuePriority;
}
```

## 5. Architecture & Design Seams

### Backend (NestJS)

- **Modular:** one feature module per domain (`workItems/`, `projects/`, `users/`) containing its controller, service, DTOs, and repository.
- **Thin controllers, thick services:** controllers parse input, call one service method, and return the result. Business rules live in services.
- **DTOs at the boundary:** validate every incoming payload; never return raw ORM entities — map to response DTOs.
- **SOLID:** small single-purpose services, depend on abstractions, avoid god-services.
- **Errors:** throw `ApiException` or Nest `HttpException` subclasses mapped by `ApiExceptionFilter`. Each distinct user-facing error message gets its own `code`; web decisions branch on `code`, never `err.message`. Never leak stack traces or SQL errors to clients.
- **Access seams:**
  - Routes under `/workspaces/:slug` use `WorkspaceMemberGuard` (`@WorkspaceRead`/`@WorkspaceWrite`).
  - Routes under `/projects/:identifier` use `@ProjectRead()`/`@ProjectWrite()` with `@CurrentProject()`. Project access is decided only in `ProjectAccessResolver`. `apps/api/src/architecture.spec.ts` enforces this.
- **Permissions:** role permissions are read from DB (`role_permissions`) and evaluated through `@repo/contracts` helpers — never compare role names directly in backend or frontend runtime code, and never read default permission sets at runtime.
- **Decide on locked rows:** any value a write depends on (role, membership, counter, count) is read inside the write's transaction from a locked row (`lockProjectForActor`, `lockWorkspaceForActor`), never taken from what the HTTP guard read earlier.
- **Bounded & rate-limited:** bound every collection response (with total count where needed), rate-limit auth/write endpoints and 403/404-probing lookups, and bound any log line an outsider can trigger.
- **OWASP Top 10:** keep CORS restricted (`CORS_ORIGIN` + `OriginGuard` for cookie-authenticated state-changing requests), security headers (`helmet`), never log secrets/tokens/PII, keep dependencies patched (`pnpm audit`).

### Frontend (React)

- **Composition over configuration:** small components composed together; lift shared state only as far as needed. Extract repeated blocks (~10+ lines of logic, JSX, or CSS) into shared components/hooks/helpers rather than copying.
- **Custom hooks** for reusable logic; keep components mostly presentational.
- **Web building blocks:** build URLs exclusively with path helpers (`workspacePath`, `workspaceSettingsPath`, `projectPath`, etc.). Read route meta with `useRouteHandleMeta`. Sidebars use `SidebarNavItem`. Page headers use `pageHeader.module.css`.
- **Server state vs client state:** server data lives in TanStack Query (`ServerStateProvider` gives each signed-in user an isolated cache). Query keys live in the feature's `api/*Queries.ts`; writes update or invalidate cache cleanly. UI-only state uses `useState`/`useReducer`/context. Don't copy server data into local state.
- **Shared copy & i18n:** user-facing text and validation/error messages live in `@repo/contracts` catalog (`en` / `vi`), rendered via `t`. Domain glossary follows `/CONTEXT.md`.
- Call the API via relative `/api/...` URLs — the Vite dev server proxies them to `:3000`.

### Shared packages

- Export only the public API from `src/index.ts`. Internal helpers stay unexported.
- `@repo/ui` is consumed as source (`exports` → `./src/index.ts`); Mantine and React are **peer** dependencies — don't move them to `dependencies`.
- `@repo/contracts` builds to `dist/` (`pnpm --filter @repo/contracts build`) and holds shared domain types, permission helpers, validation constants, and i18n catalogs.

### Database

- PostgreSQL + TypeORM. `src/database/dataSourceOptions.ts` is shared by `DatabaseModule` (Nest) and `dataSource.ts` (CLI).
- Entities: `*.entity.ts` in their feature module, registered with `TypeOrmModule.forFeature()` (`autoLoadEntities` is on).
- Config is validated at startup by `src/config/env.validation.ts` — add new env vars there and to `.env.example`.
- **Repository pattern:** services talk to repositories, never to the ORM client directly from controllers.
- **No hand-written SQL in app code — use TypeORM through entities.** Preference order:
  1. `find`/`findOne`/`insert`/`update`/`delete`/`increment` with `FindOptionsWhere` objects and operators (`In`, `IsNull`, `Not`, `Or`, `LessThan`, …); locks via `lock: { mode: 'pessimistic_read' | 'pessimistic_write' }`.
  2. QueryBuilder on entity classes (`createQueryBuilder(WorkspaceMember, 'm')`) referring to **entity property paths** (`'m.memberId'`, `'u.isActive'`), never database column names (`member_id`, `is_active`). Prefer object `.where({ ... })` over strings.
  3. Reusable helpers in `src/database/` when TypeORM lacks an API (`equalsLowercase()`, `acquireTransactionLock()`). Add a helper there rather than inlining SQL.
  - ❌ `dataSource.query()` / `manager.query()` / `queryRunner.query()` with table or column names, `insert().into('table_name')`, `.returning('column_name')`, `.set({ x: () => 'column_name + 1' })`. Exceptions: migrations, and e2e tests that inspect the catalog or bypass the app on purpose.
  - Every table the app reads or writes has an entity. Append-only tables carry `@AppendOnly()` (`src/database/appendOnly.ts`).
  - Shared filters ("who is addable", "active user", live non-deleted rows) live in one `FindOptionsWhere` constant reused across queries.
- **Migrations only:** every schema change ships as a migration. Before adding a unique index/constraint, check for violating rows. Every FK column gets a full index (partial indexes do not serve FK lookups).

## 6. Testing Strategy

| Layer            | Tool                                   | What to test                                                          |
| ---------------- | -------------------------------------- | --------------------------------------------------------------------- |
| API unit         | Vitest + `@nestjs/testing`             | Services: business rules, edge cases, error paths. Mock repositories. |
| API e2e          | Vitest + Supertest (`test:e2e`)        | Controllers end-to-end: status codes, validation, auth, concurrency.  |
| Web/UI component | Vitest + React Testing Library (jsdom) | Render + user interactions; query by role/label, not test IDs.        |
| Web integration  | Vitest + RTL                           | Hooks + components together with a mocked API.                        |

- Web/UI tests match `src/**/*.test.{ts,tsx}`; `src/test/setup.ts` loads jest-dom matchers and stubs `matchMedia`/`ResizeObserver` for Mantine. Wrap rendered components in `<AppUiProvider>`.
- Import test APIs explicitly (`import { describe, it, expect, vi } from 'vitest'`) in web/ui/contracts; API tests use Vitest globals.
- ⚠️ `AppModule` connects to PostgreSQL, so e2e tests need `docker compose up -d postgres` and `apps/api/.env`. They run against `<db>_test` (created and migrated by `test/e2eGlobalSetup.ts`) and truncate it between tests. Build the app with `createE2eApp()`.
- ⚠️ API tests need **Node 24** (`crypto.argon2`).
- **Guard suites** turn review lessons into red tests — extend them rather than bypass them:
  - `apps/api/src/architecture.spec.ts` checks route metadata (auth, `WorkspaceMemberGuard`, `ProjectAccessGuard`, rate limits).
  - `apps/api/test/adversarialInputs.e2e-spec.ts` sends malformed bodies (`adversarialBodies()`) to every JSON write endpoint and fails on any 5xx; add a case for each new write endpoint.
  - `apps/api/test/migrations.e2e-spec.ts` reverts the newest migrations over realistic rows and compares each `down()` with a fresh database; register each new migration in `MIGRATIONS` (`test/e2eGlobalSetup.ts`).
  - Web ESLint rejects app URLs built as `` `/${…}` `` outside the path helpers.

## 7. Common Pitfalls

> ❌ Avoid all of these.

- ❌ Running `npm install` / `npx …` — use `pnpm`.
- ❌ Writing `"@repo/ui": "^0.0.0"` or `"file:../../packages/ui"` instead of `workspace:*`.
- ❌ Importing from `apps/*` inside `packages/*`, or from one app into another.
- ❌ Putting business logic, DB queries, or authorization decisions in controllers.
- ❌ Forgetting the `.js` extension on relative imports in `apps/api` — it compiles but fails at runtime.
- ❌ Raw SQL or database column names in repositories — use entities and property paths (§5 Database).
- ❌ Using `any` to silence the compiler, empty `catch` blocks, or un-awaited promises.
- ❌ Hardcoding credentials, API keys, or connection strings, or committing `.env` / `.env.*` files.
- ❌ Adding Mantine/React as a regular dependency of `@repo/ui`.

## 8. Environment Setup & Deployment

```bash
nvm use                     # Node 24 from .nvmrc
corepack enable             # lets packageManager pin pnpm@12.6.0
pnpm install
cp apps/api/.env.example apps/api/.env
docker compose up -d postgres redis
pnpm dev
```

- API: http://localhost:3000/api (`GET /api/health` for probes) — Web: http://localhost:5173
- **Database:** `pnpm --filter @repo/api migration:run`. Bootstrap instance admin: `pnpm --filter @repo/api user:create admin@openplany.dev "Admin" --instance-admin`.
- **Docker & Production:** `apps/api/Dockerfile` builds from repo root (`turbo prune @repo/api --docker`). Web builds static files to `apps/web/dist`. All config comes from env vars (`apps/api/.env.example`); web public vars use `VITE_` prefix (never secrets). Use Nest `Logger` (no `console.log`), never log secrets or PII.

<!-- openspec-workflow-kit:start (managed by the kit installer; edit outside these markers) -->
## OpenSpec workflow

This repository works spec-first with three agents. Read `openspec/README.md` once for the whole picture, and run `python3 openspec/scripts/gate.py info` to see this project's owner, branches, components, agent names and **which role this checkout belongs to**.

| Role | Agent | Skills |
|---|---|---|
| Designer | Claude Code | `openspec-setup-standards`, `openspec-explore`, `openspec-propose`, `openspec-to-tickets`, `openspec-analyze-change`, `openspec-update-change` |
| Coder | Antigravity, model Neon | `openspec-apply-change`, `coder-verify-change`, `coder-fix-review` |
| Reviewer | Antigravity, model Carbon | `review-change`, `reviewer-merge-change` |
| Any agent, when the owner asks | | `release-change` (pull request of one tested change into the base branch), `hotfix` |

Rules every agent follows:

- Do only your role's work, in your role's checkout. The designer and the reviewer never write feature code; the coder never edits `proposal.md`, `specs/`, `design.md`, `analysis.md`, `test-cases.md`, `checks.txt`, `openspec/standards.md` or `openspec/project-standards.md`, and in `tickets/` changes only `**Status:**` and ticks.
- Start every step (and every ticket in step 4 or fix batch in step 7) with `git fetch origin`, `git switch change/NNNN-<name>` and `git pull --ff-only origin change/NNNN-<name>`; end every push of that branch by checking `python3 openspec/scripts/gate.py sync <name>` (`GATE PASS`: confirms `0/0` with `origin` and automatically runs `git switch --detach` to release the branch so other worktrees and agents can switch and pull without error), then notify the next agent through ai-memory. After pushing the merge branch (steps 3 and 9), always run `git switch --detach` too. Never force-push, rebase or reset a shared branch; a diverged branch means stop and tell the owner.
- Branches: change branches start from the base branch (`gate.py info`); the merge branch receives the approved spec from the designer at approval (`gate.py verify-spec`, spec only) and the finished change from the reviewer in `reviewer-merge-change`, with the owner's go-ahead. Nobody merges into or pushes the base branch: it changes only through pull requests the owner merges. Never merge the merge branch into a change branch. Releases: one change at a time, a pull request from its change branch into the base branch (`release-change`). Hotfixes: `hotfix/<name>` from the base branch, with pull requests into both branches (`hotfix`). The owner merges pull requests; agents never do.
- Write reports in your own words, citing real `file:line` and test `file:line`; never copy from the other role's report or your earlier round. The gate checks.
- Every hand-off needs `GATE PASS` from `openspec/scripts/gate.py`. When the gate fails, fix the work, never the gate or `evidence/`.
- Read `openspec/standards.md` (universal baseline `S1`–`S10`), `openspec/project-standards.md` (project rules `PS1`…, confirmed with the owner via `openspec-setup-standards` before the first approval) and `openspec/lessons.md` before designing, building or reviewing a change.
- Look up framework APIs in the installed sources and docs; never guess them. Never add or upgrade dependencies unless a ticket says so.
- Stuck twice on the same error, or a ticket is unclear or too big: stop and tell the user what you tried.
<!-- openspec-workflow-kit:end -->
