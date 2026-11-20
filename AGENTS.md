# arise

## Hard rules

- Write code only: no comments in source files.
- Never reference any consumer project in this repo.
- Migrations in `packages/core/src/migrations.ts` are append-only. All SQL lives in `packages/core/src/store/` (repositories on Kysely); nothing else calls `prepare`.
- Display status is derived at read time and never stored.
- Layering: `@arise/sdk` imports nothing from arise; core imports only sdk; adapters import only core and sdk; `@arise/builtins` imports only sdk; server imports core, adapters, builtins and sdk; cli and mcp talk to the daemon over HTTP only.
- Core stays generic: no GitHub, VCS, PR, merge, plan, verify, bot-name or chat-tool words in `packages/core/src` (`scripts/rules.ts` enforces it). Domain behaviour goes in a built-in integration (`packages/builtins`); user-defined behaviour is a script, never code that arise loads.
- No `any`, no non-null assertions (`!`), no enums, no default exports, no `console` outside the cli, no nested ternaries.
- No `biome-ignore` or inline config of any kind; it counts as a comment. Fix the code instead.
- Handle every promise, handle every switch case, narrow `unknown` before use.
- Hard separation: anything user-defined (bots, skills, tools, MCPs, pipelines, cron jobs, webhooks, notifiers, scripts, secrets) lives in `~/.arise/` or a project's `.arise/`, never in this repo. The repo ships generic `defaults/`, the built-ins in `packages/builtins` and samples in `examples/` only. Never write registries into the source tree; only `.arise/config.yaml` is tracked under `.arise/`, and `shadows/`, `local/` and `*.local.yaml` are never tracked.
- Run `bun run denylist` before committing: it scans tracked paths and contents for the patterns in `~/.arise/denylist.txt` (CI uses the `ARISE_DENYLIST` secret). Never print or commit the patterns themselves.
- Never commit with failing checks: `bun run check` (lint, format, typecheck, test, build) must pass.

## Stack

- Bun is the package manager, runtime (`bun:sqlite`, `Bun.serve`) and test runner (`bun:test`). Packages run from `src` with no build step; only the dashboard builds.
- Biome lints and formats; `scripts/rules.ts` enforces no comments, no consumer project references, layering (including builtins importing only `@arise/sdk`), no domain words in core and the 400-line file limit; `scripts/denylist.ts` enforces the denylist and forbidden paths.
- Dashboard: React, Vite and Tailwind CSS v4 utilities.

## Commands

- `bun run lint`, `bun run format`, `bun run format:check`, `bun run typecheck`, `bun test`, `bun run build`, `bun run check`, `bun run denylist`.
- Pre-commit hook runs the denylist check on staged content, then lint, format check and typecheck.

## Reference

- Plan: docs/plan.md.
- Extending arise (scripts, protocol, cron, webhooks, notifiers): docs/scripts.md.
- HTTP API: docs/api.md.
- Setup and local layout: docs/setup.md.
