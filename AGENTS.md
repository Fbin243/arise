# arise

## Development continuity

- Before developing, read `docs/refactor/README.md`, `docs/refactor/progress.md`, and the relevant phase in `docs/refactor/plan.md`. Do not assume the plan is already implemented.
- Update tracked progress with completed work, verification results, deferred items and explicit next steps before handing work to another session. Update the plan when an approved decision changes it.
- Phase 3 is interrupted: read `docs/refactor/phase-3/progress.md` before resuming it. Its WIP patch is not production-ready code. Never apply it twice.

## Hard rules

- YAML is configuration only: values computed from data belong in a script.
- Write code only: no comments in source files.
- Never reference any consumer project in this repo.
- Migrations in `packages/core/src/migrations.ts` are append-only. All SQL lives in `packages/core/src/store/` (repositories on Kysely); nothing else calls `prepare`.
- Display status is derived at read time and never stored.
- Layering: `@arise/sdk` imports nothing from arise; core imports only sdk; adapters import only core and sdk; `@arise/builtins` imports only sdk and `@arise/client`; `@arise/client` imports only sdk and the `AppType` type from `@arise/server/api`; server imports core, adapters, builtins and sdk; cli and mcp talk to the daemon over HTTP only.
- Core stays generic: no GitHub, VCS, PR, merge, plan, verify, bot-name or chat-tool words in `packages/core/src` (`scripts/rules.ts` enforces it). Domain behaviour goes in a built-in integration (`packages/builtins`); user-defined behaviour is a script, never code that arise loads.
- No `any`, no non-null assertions (`!`), no enums, no default exports, no `console` outside the cli, no nested ternaries.
- No `biome-ignore` or inline config of any kind; it counts as a comment. Fix the code instead.
- Handle every promise, handle every switch case, narrow `unknown` before use.
- Hard separation: anything user-defined (bots, skills, tools, MCPs, pipelines, cron jobs, webhooks, notifiers, scripts, secrets) lives in `~/.arise/` or a project's `.arise/`, never in this repo. The repo ships generic `defaults/`, the built-ins in `packages/builtins` and samples in `examples/` only. Never write registries into the source tree; only `.arise/config.yaml` is tracked under `.arise/`, and `shadows/`, `local/` and `*.local.yaml` are never tracked.
- Run `bun run denylist` before committing: it scans tracked paths and contents for the patterns in `~/.arise/denylist.txt` (CI uses the `ARISE_DENYLIST` secret). Never print or commit the patterns themselves.
- Never commit with failing checks: `bun run check` (lint, format, typecheck, quality ratchet, knip, sdk api, tests with coverage, diff coverage, build) must pass.
- Never raise a count in `scripts/quality-baseline.json`: the ratchet may only go down. Lower it with `bun run quality:update` in the same change that fixes the violations. A metric whose phase in `scripts/phase.json` has been reached must be 0.
- New code must have tests: every non-index source file in `packages/core/src` and `packages/sdk/src` has a `<name>.test.ts` beside it (or under `__tests__`), every `test`/`it` block contains an `expect`, and changed lines meet diff coverage (90% core and sdk, 70% elsewhere).
- A bug fix comes with a test that reproduces the bug. Commit messages follow Conventional Commits (`type(scope): subject`).

## Stack

- Bun is the package manager, runtime (`bun:sqlite`, `Bun.serve`) and test runner (`bun:test`). Packages run from `src` with no build step; only the dashboard builds.
- Biome lints and formats (`biome.ratchet.json` extends it with the rules that are still being burned down); `scripts/rules.ts` enforces no comments, no consumer project references, layering (including builtins importing only `@arise/sdk`), no domain words in core and the 500-line file limit; `scripts/denylist.ts` enforces the denylist and forbidden paths.
- Dashboard: React, Vite and Tailwind CSS v4 utilities.

## Commands

- `bun run lint`, `bun run format`, `bun run format:check`, `bun run typecheck`, `bun test`, `bun run build`, `bun run check`, `bun run denylist`.
- Quality gate: `bun run ratchet` (baseline comparison), `bun run quality:update` (rewrite lint/architecture baselines after an improvement; does not raise coverage floors), `bun run knip` (unused exports, files, dependencies), `bun run sdk:api`, `bun run test:coverage`, `bun run coverage` (fixed floors: core 80, sdk 90, others 60; cli 44.2 and dashboard 57.4 as legacy exceptions), `bun run coverage:diff` (changed lines vs the merge-base with `main`).
- CI only: `bun run audit` (runs `bun audit`, needs the network) and `bun run mutation` (StrykerJS on a small slice of core; report only, never part of `check`).
- Pre-commit hook runs the denylist check on staged content, then lint, format check and typecheck. The commit-msg hook enforces Conventional Commits and warns when a `fix:` commit stages no `*.test.ts`.

## Reference

- Plan: docs/plan.md.
- Extending arise (scripts, protocol, cron, webhooks, notifiers): docs/scripts.md.
- HTTP API: docs/api.md.
- Setup and local layout: docs/setup.md.
