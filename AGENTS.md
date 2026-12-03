# arise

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
- Hard separation: anything user-defined (agents, skills, tools, MCPs, pipelines, cron jobs, webhooks, channels, scripts, secrets) lives in `~/.arise/` or a project's `.arise/`, never in this repo. The repo ships generic `defaults/`, the built-ins in `packages/builtins` and samples in `examples/` only. Never write registries into the source tree; only `.arise/config.yaml` is tracked under `.arise/`, and `shadows/`, `local/` and `*.local.yaml` are never tracked.
- Run `bun run forbidden-paths` before committing: it rejects forbidden tracked paths using built-in rules, with no private file or environment dependency. This is not a content or secret scanner.
- Before committing, `bun run check:fast`, the relevant regression tests for changed behavior and `bun run forbidden-paths` must pass. Never ignore a known failing check. The fast suite is a smoke subset, not proof that all affected behavior passes.
- Full `bun run check` (lint, format, typecheck, knip, sdk api, all tests with coverage, diff coverage, build) runs in CI and must pass on the exact revision before merge. Keep all full-suite tests and coverage floors; local fast checks never replace CI approval.
- Every lint rule and every `scripts/rules.ts` check is a hard error with no baseline: fix the code, never add a suppression, an override or an allowance. Functions stay within 4 parameters, 80 lines and cognitive complexity 15; no `as unknown as`, no `as never`, no swallowed rejections (`.catch(() => undefined)`, empty `catch`, `void error`), no git terms in core or sdk, no barrel files or re-exports outside package entrypoints, no `process.env` outside the env modules, no property access through an index signature.
- New code must have tests: every non-index source file in `packages/core/src` and `packages/sdk/src` has a `<name>.test.ts` beside it (or under `__tests__`), every `test`/`it` block contains an `expect`, and changed lines meet diff coverage (90% core and sdk, 70% elsewhere).
- A bug fix comes with a test that reproduces the bug. Commit messages follow Conventional Commits (`type(scope): subject`).
- For UI state, clocks, search, lists, streams, graphs or transcript reads, follow [bounded UI work](docs/insights/bounded-ui-work.md): keep work proportional to the visible or changed data, preserve search and freshness, and test large fixtures before claiming responsiveness.

## Stack

- Bun is the package manager, runtime (`bun:sqlite`, `Bun.serve`) and test runner (`bun:test`). Packages run from `src` with no build step; only the dashboard builds.
- Biome lints and formats (every rule is an error; the only overrides are the package entrypoints, the env modules and test files); `scripts/rules.ts` enforces no comments, no consumer project references, layering (including builtins importing only `@arise/sdk`), no domain words in core, no git terms in core and sdk, no `as unknown as`/`as never`, no swallowed rejections, SQL only in the store, a sibling test for every core and sdk source, a test with no `expect`, and the 500-line file limit for every package; `scripts/forbidden-paths.ts` enforces built-in forbidden tracked paths.
- Dashboard: React, Vite and Tailwind CSS v4 utilities.
- Desktop: `packages/desktop` is a Tauri v2 shell with a TypeScript `src/` and a Rust crate in `src-tauri/`. It imports no arise package and talks to the daemon over HTTP only. Rust has its own gate, `bun run desktop:check` (`cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, package typecheck and tests), run by the `desktop-check` CI job; `bun run check` does not need Rust.
- Rust rules: no comments of any kind (`//`, `///`, `//!`, `/* */`), files stay under 500 lines (both enforced by `scripts/rules.ts`), and `[lints.clippy]` in `Cargo.toml` denies `unwrap_used`, `expect_used`, `panic` and `todo`. Commit `Cargo.lock`; never commit `src-tauri/target`, `gen` or `binaries`.

## Commands

- Local feedback: `bun run test:fast` runs a curated smoke subset without coverage, daemon startup or binary builds; `bun run check:fast` adds lint, format check and workspace typecheck. Also run targeted regressions for changed behavior, even when outside the fast subset.
- Full CI gates: `bun run check` and the separate `bun run desktop:check` job. Do not repeatedly run the full suite during local edit loops; use CI results to gate merge.
- Native upgrade and recovery tests (compiled binaries, real daemons, serial): `bun run test:native`. They are excluded from `bun run test` and `bun run check` and run only in the release workflow; run them locally when changing `packages/server/src/upgrade`, signing or the compiled product.
- Other commands: `bun run lint`, `bun run format`, `bun run format:check`, `bun run typecheck`, `bun test`, `bun run build`, `bun run forbidden-paths`.
- Quality gate: `bun run knip` (unused exports, files, dependencies), `bun run sdk:api`, `bun run test:coverage`, `bun run coverage` (fixed floors: core 80, sdk 90, every other package 60, no exceptions), `bun run coverage:diff` (changed lines vs the merge-base with `main`).
- CI only: `bun run audit` (runs `bun audit`, needs the network).
- Pre-commit hook checks all tracked index paths with `bun run forbidden-paths`, then runs `bun run check:fast`. The commit-msg hook enforces Conventional Commits and warns when a `fix:` commit stages no `*.test.ts`.

## Reference

- Architecture: docs/architecture.md.
- Extending arise (scripts, protocol, cron, webhooks, channels): docs/scripts.md.
- HTTP API: docs/api.md.
- Setup and local layout: docs/setup.md.
