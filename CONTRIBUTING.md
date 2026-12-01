# Contributing

Arise is a Bun monorepo written in TypeScript. Use this guide to set up a checkout and verify a contribution.

## Setup

Use [Bun](https://bun.sh) 1.4+ and `git`. Install the shared managed OpenCode runtime, pinned to the exact `@opencode/client` dependency (currently 2.3.2). Configure its model providers as described in [Setup](docs/setup.md#opencode-runtime).

```bash
git clone https://github.com/Fbin243/arise.git
cd arise
bun install --frozen-lockfile
bun run runtime:install
```

Run `bun install --frozen-lockfile` and `bun run runtime:install` again after every `git pull` or branch switch. The runtime installer reuses an exact matching version without downloading. A stale `node_modules` shows up as errors such as `Cannot find module '@arise/sdk/plugin'`.

The daemon and CLI workspace packages run from source. `bun run build` builds the dashboard; the desktop app has a separate build described below. To use your checkout as the `arise` command, run `bun link` in `packages/cli`.

## Before you push

```bash
bun run check
bun run forbidden-paths
```

`bun run check` runs lint, format check, typecheck, unused-code analysis, SDK API, desktop-version and config-schema checks, tests with coverage, per-package and diff-coverage gates, and the dashboard build.

`bun test` runs tests without the other quality gates. Its documentation test checks recognized CLI command/subcommand names in selected Markdown files; it does not validate every flag, argument, link or example. Run `bun run docs:check` for that command-name check alone. `bun run format` fixes formatting.

`bun run forbidden-paths` checks all tracked index paths, including staged additions and files missing from the working tree. Built-in rules reject `shadows/`, `local/`, `*.local.yaml` and non-config `.arise/` entries. No private file or environment configuration is required. It does not scan content or secrets. The former `denylist` commands have been replaced, without compatibility aliases; use `bun run forbidden-paths:history` for historical paths and informational review.

Git hooks (installed by `bun install`) check staged content, lint, format and types, and enforce commit messages.

## Desktop app

`packages/desktop` is the Tauri v2 desktop shell. You only need Rust for it; `bun run check` never requires Rust.

- Install the stable Rust toolchain with `rustup` (including `clippy` and `rustfmt`).
- On Linux, install the WebKit build dependencies: `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf` and `build-essential`. On macOS the Xcode command line tools are enough.
- `bun run desktop:check` runs `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, and the package typecheck and tests. CI runs it in the `desktop-check` job.
- Run the shell with `bun run --filter @arise/desktop tauri dev` after preparing the sidecar: `bun run build:binary --host && bun run desktop:sidecar --host`. `bun run desktop:build` does both and produces the bundles.
- `bun run desktop:version` checks that the desktop version files match the root version; `bun run desktop:version --set <version>` updates them.
- Releases are built by `.github/workflows/release.yml` (see [Release validation](docs/release-checklist.md)). `bun scripts/release.ts bump <version>` updates every version; `bun scripts/release.ts verify-tag v<version>` checks them against a tag.
- The dashboard is not part of the desktop bundle. Do not make the daemon's dashboard serving or login depend on the desktop app.
- Rust sources follow the same rules as TypeScript: no comments, files under 500 lines, and no `unwrap`, `expect`, `panic!` or `todo!` (denied in `Cargo.toml`). Commit `Cargo.lock`.

## Commits and pull requests

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): subject`, with `!` and a `BREAKING CHANGE:` footer for incompatible changes. A `fix:` commit must include a test that reproduces the bug. Keep pull requests small and focused, and describe what changed and how you verified it.

## Rules

- No comments in source files, Rust included. Make the code say it, and put explanations in `docs/`.
- No `any`, no non-null assertions (`!`), no enums, no default exports, no nested ternaries, no `console` outside `packages/cli`, no `biome-ignore` or inline lint configuration. Handle every promise and every switch case, and narrow `unknown` before use.
- Respect the package layering: `@arise/sdk` imports nothing from arise; `core` imports only `sdk`; `adapters` import only `core` and `sdk`; `builtins` import only `sdk` and `@arise/client`; `client` imports only `sdk` and the `AppType` type from `@arise/server/api`; `server` imports `core`, `adapters`, `builtins` and `sdk`; `cli` and `mcp` talk to the daemon over HTTP only.
- Core stays generic: no GitHub, VCS, pull request, merge, plan, verify or chat-tool vocabulary in `packages/core/src`. Domain behaviour goes in a built-in integration under `packages/builtins`; user-defined behaviour is a script that arise runs, never code that arise loads.
- YAML is configuration only. Values computed from data belong in a script.
- Database migrations in `packages/core/src/migrations.ts` are append-only. All SQL lives in `packages/core/src/store/`.
- Display status is derived when read and never stored.
- User-defined content (agents, pipelines, scripts, secrets) never goes in this repository. It lives in `~/.arise/` or a project's `.arise/`; the repository ships only generic `defaults/`, the built-ins and `examples/`.
- Files stay under 500 lines.
- Tests live beside the code (`<name>.test.ts`) or under `__tests__`, and every test contains an `expect`. Line coverage floors are core 80, sdk 90 and 60 for every other package, and changed lines need 90% (core and sdk) or 70% (elsewhere) coverage.

## Reporting problems

Use the issue templates for bugs and feature requests. Report security problems privately as described in [SECURITY.md](SECURITY.md); do not open a public issue.

By contributing you agree that your contribution is licensed under the Apache License 2.0.
