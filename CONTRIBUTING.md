# Contributing

Thanks for helping. arise is a Bun monorepo written in TypeScript.

## Setup

Requirements: [Bun](https://bun.sh) 1.4+, `git`, and the [OpenCode](https://opencode.ai) CLI if you run agents.

```bash
git clone https://github.com/Fbin243/arise.git
cd arise
bun install --frozen-lockfile
```

Run `bun install --frozen-lockfile` again after every `git pull` or branch switch. A stale `node_modules` shows up as errors such as `Cannot find module '@arise/sdk/plugin'`.

Packages run from source with no build step; only the dashboard builds (`bun run build`). To use your checkout as the `arise` command, run `bun link` in `packages/cli`.

## Before you push

```bash
bun run check
bun run denylist
```

`bun run check` runs lint, format check, typecheck, unused-code analysis, SDK API and config schema checks, tests with coverage, per-package coverage floors, diff coverage and the dashboard build. `bun test` runs the tests alone and also verifies that every `arise <command>` in the documentation exists in the CLI. `bun run format` fixes formatting. `bun run denylist` scans tracked files for private patterns; it needs `~/.arise/denylist.txt` or `ARISE_DENYLIST` to check content.

Git hooks (installed by `bun install`) check staged content, lint, format and types, and enforce commit messages.

## Desktop app

`packages/desktop` is the Tauri v2 desktop shell. You only need Rust for it; `bun run check` never requires Rust.

- Install the stable Rust toolchain with `rustup` (including `clippy` and `rustfmt`).
- On Linux, install the WebKit build dependencies: `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf` and `build-essential`. On macOS the Xcode command line tools are enough.
- `bun run desktop:check` runs `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, and the package typecheck and tests. CI runs it in the `desktop-check` job.
- Run the shell with `bun run --filter @arise/desktop tauri dev` after preparing the sidecar: `bun run build:binary --host && bun run desktop:sidecar --host`. `bun run desktop:build` does both and produces the bundles.
- `bun run desktop:version` checks that the desktop version files match the root version; `bun run desktop:version --set <version>` updates them.
- Releases are built by `.github/workflows/release.yml` (see [Setup](docs/setup.md#releases)). `bun scripts/release.ts bump <version>` updates every version; `bun scripts/release.ts verify-tag v<version>` checks them against a tag.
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
