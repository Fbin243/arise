# arise

## Hard rules

- Write code only: no comments in source files.
- Never reference any consumer project in this repo.
- Migrations in `packages/core/src/store.ts` are append-only.
- Display status is derived at read time and never stored.
- Layering: core imports nothing from adapters/server/cli/dashboard; adapters import only core; server imports core and adapters; cli talks to the daemon over HTTP only.
- No `any`, no non-null assertions (`!`), no enums, no default exports, no `console` outside the cli, no nested ternaries.
- No `biome-ignore` or inline config of any kind; it counts as a comment. Fix the code instead.
- Handle every promise, handle every switch case, narrow `unknown` before use.
- Hard separation: anything user-defined (bots, skills, tools, MCPs, watchers, pipelines, triggers, secrets) lives in `~/.arise/` or a project's `.arise/`, never in this repo. The repo ships generic `defaults/` only. Never write registries into the source tree; only `.arise/config.yaml` is tracked under `.arise/`, and `shadows/`, `local/` and `*.local.yaml` are never tracked.
- Run `bun run denylist` before committing: it scans tracked paths and contents for the patterns in `~/.arise/denylist.txt` (CI uses the `ARISE_DENYLIST` secret). Never print or commit the patterns themselves.
- Never commit with failing checks: `bun run check` (lint, format, typecheck, test, build) must pass.

## Stack

- Bun is the package manager, runtime (`bun:sqlite`, `Bun.serve`) and test runner (`bun:test`). Packages run from `src` with no build step; only the dashboard builds.
- Biome lints and formats; `scripts/rules.ts` enforces no comments, no consumer project references, layering and the 400-line file limit; `scripts/denylist.ts` enforces the denylist and forbidden paths.
- Dashboard: React, Vite and Tailwind CSS v4 utilities.

## Commands

- `bun run lint`, `bun run format`, `bun run format:check`, `bun run typecheck`, `bun test`, `bun run build`, `bun run check`, `bun run denylist`.
- Pre-commit hook runs the denylist check on staged content, then lint, format check and typecheck.

## Reference

- Plan: docs/plan.md.
- Setup and local layout: docs/setup.md.
