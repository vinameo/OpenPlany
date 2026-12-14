# Repository Agent Instructions (OpenSpec + OpenCode)

## Core Engineering Principles
- Follow existing codebase conventions, directory layout, naming patterns, and error-handling idioms.
- Prefer minimal, focused changes that directly satisfy the active OpenSpec change without scope creep or drive-by refactors.
- Never read, print, log, or commit secrets, API keys, or `.env` files.
- Never run `git commit`, `git push`, or `openspec archive` inside a Worker or Reviewer session—the Lead Orchestrator owns version control commits and OpenSpec archiving.

## OpenSpec Source-of-Truth Hierarchy
When implementing or reviewing a change `<change-id>` under `openspec/changes/<change-id>/`:
1. `openspec/changes/<change-id>/specs/**/*.md` (Delta specs and every `#### Scenario:` block — **mandatory acceptance criteria**).
2. `openspec/changes/<change-id>/design.md` (Technical architecture, data flow, and any entries under `## Clarifications`).
3. `openspec/changes/<change-id>/proposal.md` & `tasks.md` (Scope boundaries and implementation checklist).
4. `openspec/specs/**/*.md` (Current baseline system specifications).

## Project Verification Commands (Single-Run / Non-Interactive)
> **Note for Setup:** Claude replaces the placeholders below with the repository's real commands during installation.

- **Typecheck:** `{{TYPECHECK_CMD}}`
- **Lint:** `{{LINT_CMD}}`
- **Unit / Integration Tests (single-run, never watch mode):** `{{TEST_CMD}}`
- **OpenSpec Strict Validation:** `openspec validate <change-id> --strict`

Every new or modified `#### Scenario:` in delta specs must be backed by automated test coverage unless `design.md` explicitly marks it manual-only.
