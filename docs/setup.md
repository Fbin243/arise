# Setup

## Install and run

Requires Bun 1.4+ and the OpenCode CLI.

```bash
bun install --frozen-lockfile
bun run build
cd packages/cli
bun link
arise daemon
```

Packages run from source; the build produces the dashboard. Prebuilt binaries, when published, are attached to [GitHub releases](https://github.com/Fbin243/arise/releases). The daemon serves the dashboard itself at `http://127.0.0.1:7777`; `arise dashboard` prints the single-use login link for any browser. The [desktop app](desktop.md) is an optional shell that starts or attaches to the same daemon and opens the same address; it does not change how the daemon serves the dashboard. Keep the daemon running and use another terminal:

```bash
arise dashboard
arise repo add /path/to/project
arise init
arise config validate
arise route test "add a health endpoint"
arise quest "add a health endpoint" --repo /path/to/project
arise status
arise show <id>
```

`arise init` writes starter `routes:` into `config.yaml`: a `router` route over your installed pipelines and a closing `else: reject`. Requests are routed by `routes:`; without routes every request is rejected with a list of available pipelines, and `arise quest --pipeline <id>` skips routing. See [Routes](config.md#routes). For an existing config add:

```yaml
routes:
  - pipeline: router
    with:
      pipelines: [code-quest]
      mode: "{{ event.mode }}"
  - else: reject
```

`arise login` connects a model provider; `arise model` lists available models. Initialise configuration with `arise init --model provider/model`, or set `model: provider/model` in `~/.arise/config.yaml`. Builtin agents inherit that model. A file-specific model wins over the default, and a config `agents.<id>.model` override wins over both. Model changes apply on the next run.

## Binary

`bun run build:binary` builds the dashboard and compiles self-contained `arise` executables into `dist/` (gitignored): `dist/arise-darwin-arm64`, `dist/arise-darwin-x64`, `dist/arise-linux-x64` and `dist/arise-linux-arm64`. Pass `--host` for the current machine only or `--target=linux-x64` (repeatable) for specific targets. Windows is not supported.

One binary is the CLI and the daemon: `arise daemon` runs the daemon, every other command talks to it over HTTP, and `arise version` prints the version without loading the server. The binary needs neither Bun nor the source tree. It embeds the defaults, the built-in packs and the dashboard, and extracts them once to `$ARISE_HOME/runtime/assets/<hash>/` at daemon start (the hash covers the content; older extractions are removed). `ARISE_DASHBOARD_DIR` still overrides the dashboard directory. User scripts ending in `.js`, `.mjs` or `.ts` are run with `bun`, which must then be on `PATH`; agent runs that use the OpenCode runtime need the OpenCode CLI on `PATH`. Without it the daemon still starts and logs a warning. `arise doctor` and `GET /api/health/doctor` report the `runtime` check as `warn` ("install opencode to run agent steps"), the dashboard shows a persistent banner with the install command until the check is `ok`, and agent runs that use OpenCode fail with "opencode runtime unavailable: opencode not found on PATH"; restart the daemon after installing it. The `llm` and `acp` runtimes and pipelines without agent steps are not affected.

An embedding application (such as a desktop shell) can set `ARISE_PARENT_PID` to its own process id. The daemon then checks every 2 seconds that this process still exists (`kill -0`) and shuts down gracefully, as on `SIGTERM`, within seconds of its disappearance, so a crashed parent leaves no orphan. A restart (`SIGUSR2` or `POST /api/restart`) keeps the variable. While running, the daemon writes `$ARISE_HOME/state/daemon.pid` (mode `0600`): line 1 is the daemon pid, line 2 the `ARISE_PARENT_PID` when set. A graceful stop removes it; after a crash the file may be stale, so check that the pid is alive before trusting it.

The desktop app bundles this binary as a sidecar and starts `arise daemon` with `ARISE_PARENT_PID` set; see [Desktop app](desktop.md). The bundled daemon uses the same `ARISE_HOME` (default `~/.arise`) and `ARISE_PORT` as a daemon you start yourself, so the app attaches to a running daemon instead of starting a second one.

`bun run binary:smoke` builds the host binary (`--no-build` reuses `dist/`, `--binary=<path>` tests another file, `--idle=<seconds>` sets the idle time before measuring memory), then runs `arise version`, starts `arise daemon` from an empty directory with a temporary `ARISE_HOME` and free ports, with a minimal `PATH` (no OpenCode, no `gh`) and a dummy `GITHUB_TOKEN`, and checks `/api/health`, the dashboard index, the `code-quest` pipeline and the `github` webhook. It prints the binary size, the time to a healthy daemon and the resident memory, and fails when one exceeds `scripts/perf-budget.json` (startup 2000 ms, memory 250 MB, binary 120 MB). `--startup-ms`, `--rss-mb` and `--binary-mb` override single budgets. CI runs the smoke for `linux-x64` with a 5000 ms startup limit, because shared runners are several times slower than a workstation; the release gate keeps the committed budget.

## Credentials and listeners

The API/dashboard binds `127.0.0.1:7777` (`ARISE_HOST`, `ARISE_PORT`). All `/api/*` routes and SSE require bearer or dashboard-session authentication except minimal `GET /api/health`. Authenticated `GET /api/status` includes STOP state.

The daemon uses `ARISE_API_TOKEN` when set, otherwise creates `$ARISE_HOME/state/api-token` (mode `0600`). This credential grants full API access. CLI, MCP, Telegram and the default Node/Bun client transport read the environment variable, then the file; use the same home/environment as the daemon. Custom fetch transports must supply credentials themselves.

`arise dashboard` prints a single-use login link valid for two minutes. Startup logs also contain one. Opening the link creates an HttpOnly, SameSite=Strict cookie for API requests and streams. Sessions end on daemon restart, after 12 hours, or on `POST /api/dashboard/logout`. Browser writes require an allowed Origin.

The main listener answers `403` to any request whose `Host` is not `127.0.0.1`, `localhost` or `[::1]` (any port), even with a valid token; this blocks DNS rebinding. Add names reached through a reverse proxy or LAN with `ARISE_ALLOWED_HOSTS`, a comma list of `host` (any port) or `host:port` entries. Each listed host is also accepted as a browser Origin (`http://` and `https://`).

`ARISE_HOST` (default `127.0.0.1`) sets the bind address of the main listener. A non-loopback value, such as `0.0.0.0`, makes the daemon refuse to start unless `ARISE_API_TOKEN` is set in the environment or the home `.env`; the generated token file is never used for exposed binds. The daemon logs a warning when it binds beyond loopback. Treat the token as the only protection and publish the port to loopback or a trusted network only. The webhook listener always binds `127.0.0.1`.

Webhooks have a separate loopback listener, `ARISE_WEBHOOK_PORT`, default `ARISE_PORT + 1` (`7778`). Only `GET /health` and `POST /hooks/:id` exist there. Set each entry's `verify` before exposing it. API credentials and dashboard login links do not belong in webhook URLs.

`ARISE_TUNNEL=none` is the default. `ARISE_TUNNEL=quick` starts cloudflared against only the webhook listener. The main listener also rejects Cloudflare-forwarded requests. The webhook listener applies the same `Host` allowlist, plus the quick tunnel hostname, which is learned when the tunnel comes up because it is random per start. A reverse proxy in front of the webhook port must have its public hostname in `ARISE_ALLOWED_HOSTS`. Never expose the main API/dashboard port publicly. See [SECURITY.md](../SECURITY.md) for the threat model and how to report vulnerabilities.

## OpenCode runtime

Agents with `runtime: opencode` run on a private OpenCode server that the daemon starts, health-checks, restarts after a crash and stops on shutdown. It is separate from any OpenCode you use yourself: it listens on a free loopback port with a random password and keeps its state under `$ARISE_HOME/runtime/opencode/`:

- `config/opencode.json` and `config/bound-skills/`: generated on every registry load; never edit them.
- `data/` (including `opencode.db`), `state/`, `cache/`, `home/`, `xdg-config/`: server state. Sessions created by arise are stored here and do not show up in your own OpenCode.

The server does not read your machine or user scope: not `~/.config/opencode`, `~/.claude`, `~/.agents`, nor your OpenCode database and logins. arise sets `OPENCODE_CONFIG_DIR`, `OPENCODE_TEST_HOME`, `OPENCODE_DB` and the `XDG_*` directories to private folders, and strips any inherited `OPENCODE_*` variable, so a global `AGENTS.md`, global skills and global plugins never reach arise agents.

The repository scope is not blocked. In a quest worktree OpenCode behaves like regular OpenCode: it loads the repository's `AGENTS.md`, `.claude/` and `.opencode/` skills, `opencode.json(c)` and `.opencode/` folder, and agents, skills and MCP servers defined there appear next to the generated `arise-<id>` agents. Guidance in the agent's `system`, skills and MCP entries is still passed through the generated config.

Security notes:

- Repository configuration can widen what arise agents see and do inside the worktree (more instructions, MCP servers, skills, commands). Run arise only on repositories you trust, as you would run OpenCode in them.
- Two policies in the generated config cannot be undone by any repository file: `external_directory:*` tool use and every plugin (`plugin.use *`) are denied. Per-agent permissions from arise still deny everything the agent does not declare.
- OpenCode searches for configuration, `AGENTS.md` and `CLAUDE.md` from the worktree up to `/`. Files in directories above the repository are loaded into arise agents too; arise logs a warning once per file when it finds `opencode.json(c)`, `.opencode/opencode.json(c)`, `AGENTS.md` or `CLAUDE.md` above the repository root.

Permissions are enforced by OpenCode; see [Configuration](config.md#opencode-permissions).

Provider credentials: the server inherits the daemon's environment, so provider variables such as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `AWS_*` work as usual. Accounts connected with `arise login` are saved in the arise-owned database. Provider login is separate for arise: logins stored by your own OpenCode are never read or copied (OpenCode 2.3.0 keeps them in its database and offers no read-only reference), so run `arise login` or export the provider variable for the daemon.

arise supports OpenCode 2.3.0. The daemon logs a warning at startup if the binary reports another version; unknown tools stay denied. The OpenCode CLI must be on `PATH` of the daemon.

## Local data

The home is `~/.arise/`, overridden with `ARISE_HOME`. It contains:

- `config.yaml`: settings and pack declarations.
- `.env`: secrets; process variables take precedence. Keep mode `0600`.
- `agents/`, `skills/`, `tools/`, `mcps/`, `pipelines/`, `cron/`, `webhooks/`, `channels/`, `watchers/`, `triggers/`, `actions/`, `events/`, `guardrails/`, `runtimes/`: registry files.
- `scripts/`: your executables; `schemas/`: editor schemas written by init.
- `arise.db`: orchestration state; `state/`: generated API/webhook credentials and `daemon.pid`.
- `runtime/opencode/`: private OpenCode server state, see above.
- `runtime/assets/`: assets extracted by the compiled binary.
- `worktrees/`: repository-backed quest workdirs; `workspaces/`: repository-free scratch workdirs.
- `logs/daemon.log`, `cron/output/`, `STOP`.

Back up arise by stopping the daemon and copying `$ARISE_HOME` (database, registries and `.env`). The database is upgraded automatically on startup; see Upgrade and rollback.

Managed projects may supply `config.yaml` and registry folders under `<project>/.arise/`. Bundled defaults and built-in packs provide base entries; user/project layers override them. Invalid registry entries surface problems in the log, dashboard and API. API edits reload configuration; restart after direct disk edits when a reload has not occurred.

`workspace.base` defaults to `main`; `auto` uses each repository's default branch. `workspace.keep` preserves repository-free scratch directories. `ARISE_WORKTREE_ROOT` overrides the worktree root; `ARISE_WORKSPACE` selects the fallback workspace repository. See [Configuration](config.md).

Secrets are loaded at startup from the environment and home `.env`. `GITHUB_TOKEN` falls back to `gh auth token`. A missing `ARISE_WEBHOOK_SECRET` is generated in `state/webhook-secret`. Generated credentials are not written into `.env`.

## Built-in integrations

Configure built-ins under `modules.<id>`, or use the Integrations page and `arise integration list`, `arise integration enable <id>`, `arise integration disable <id>`. Invalid integration settings disable that integration with reported problems; dependent pipelines cannot run.

The code planner uses `modules.code.plan.mode`: `auto`, `grill`, `direct`. Override per quest with `--grill` or `--direct`. Answer with `arise answer <id> "..."`, approve with `arise approve <id>`, request revisions with `arise feedback <id> "..."`.

For Telegram, set `ARISE_TELEGRAM_TOKEN` and `ARISE_TELEGRAM_CHAT_ID` in the home `.env`; it only accepts that chat. It is a channel and authenticated HTTP client. To run separately, set `modules.telegram.enabled: false` and run `bun packages/server/src/boot/telegram-main.ts`, with matching API credentials and `ARISE_API_URL` or `ARISE_PORT`. Locale is selected by `ARISE_LOCALE` or `notify.locale`.

For an OpenAI-compatible provider:

```yaml
llm:
  providers:
    openai:
      baseURL: https://api.openai.com/v1
      apiKey: OPENAI_API_KEY
```

An agent can use `runtime: llm` with a provider/model name. `apiKey` names a secret variable, not its value.

Add `pricing` so the `llm` runtime reports real cost. Prices are USD per 1M tokens:

```yaml
llm:
  providers:
    openai:
      pricing:
        input: 2.5
        output: 10
```

Cost of a run is `(inputTokens * input + outputTokens * output) / 1,000,000` and counts toward `limits.maxCostPerQuestUsd`, `limits.maxCostPerDayUsd` and `limits.byLabel`. A provider without `pricing` reports `$0`, so those limits never trigger for its runs; the daemon logs a warning the first time such a provider is used.

## MCP and packs

Run `bun /path/to/arise/packages/mcp/src/main.ts` as a stdio MCP server. It uses the same daemon URL and credentials as the CLI.

Tools cover quest reads (`arise_status`, `arise_show`, `arise_logs`), start/control (`arise_start_quest`, `arise_decide`, `arise_message`, `arise_restart`, `arise_stop`), convenience controls, global stop/resume, repositories, models, worktrees, registry list/get/save/test, pipeline run and watch management. MCP registry operations cover agents, skills, tools, MCPs, pipelines, cron, webhooks and channels; they do not expose every HTTP registry kind.

Install reviewed workflows with `arise pack add <source>`. See [Packs](packs.md). Import skill folders with `arise skills import /path/to/skills --dry-run`, then repeat without `--dry-run`.

## Upgrade and rollback

Before pending migrations on an existing database, arise creates a consistent SQLite backup beside it: `arise.db.bak-<schema-index>-<timestamp>-<unique-id>`. Startup logs its path and retains the five most recent automatic backups. Fresh, in-memory and up-to-date databases are not backed up.

Backup failure stops startup before migration. A database newer than the running application is refused. For rollback, stop the daemon, preserve the current database and its `-wal`/`-shm` files elsewhere, then copy a compatible backup to `arise.db` with no stale sidecars alongside it. Start the matching application version. Restoring discards changes since the backup.

## Releases

A release is built by `.github/workflows/release.yml` from a tag `v<major>.<minor>.<patch>` or `v<major>.<minor>.<patch>-rc.<n>`.

**Approved private RC exception:** the real private release candidate may publish from `main` without a prior nonpublishing dry run, clean-machine validation or the pre-public history gate. Mandatory builds, checksums and extracted-sidecar smoke must pass during that real RC workflow before publication. Missing content denylist patterns do not block this private RC: forbidden-path checks always run, and the workflow warns prominently in annotations, its summary and release notes that no content scan occurred. Effective configured patterns are enforced normally; public releases fail without them. Real-pattern content and full-history scans remain mandatory before making the repository public. This does not waive or approve any public stable-release gate.

1. Bump every version: `bun scripts/release.ts bump 1.0.0-rc.1`. It rewrites the version of the root and every workspace `package.json` and, through `scripts/desktop-version.ts`, the desktop `package.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, then runs `bun install --lockfile-only --ignore-scripts` to synchronize `bun.lock`. Review the diff (versions and lockfile only), verify `bun install --frozen-lockfile`, and make sure `CHANGELOG.md` has a section for the version; a release candidate falls back to the section of its base version (`## [1.0.0]` for `1.0.0-rc.1`).
2. Open a pull request, merge it into `main`, then tag the merge commit and push the tag: `git tag -a v1.0.0-rc.1 -m v1.0.0-rc.1 && git push origin v1.0.0-rc.1`.
3. The workflow runs `verify` (tag format, version lockstep with `bun scripts/release.ts verify-tag <tag>`, the publication tag being on `main`, denylist, `bun run check`, audit), `cli` (four tarballs `arise-<version>-<os>-<arch>.tar.gz` containing `arise`, `LICENSE`, `NOTICE` and `README.md`; macOS binaries are ad-hoc signed; the native binary runs `binary:smoke` with 60 seconds idle and the install script), `desktop` (native macOS arm64 on `macos-15`, Intel on `macos-15-intel`, Linux x64 on `ubuntu-22.04`; target-specific sidecar before platform-specific bundles, 150 MiB file budget, and `binary:smoke` on the sidecar extracted from each `.dmg`, AppImage and `.deb` without opening a GUI), `checksums` (`SHA256SUMS`), `provenance` (public repositories only), and `release` (after mandatory builds and applicable provenance succeed, marked as a prerelease for `-rc.N` tags, with changelog notes and unsigned-app instructions).

To try a release without publishing, run the workflow from the Actions tab or `gh workflow run release.yml --ref <branch> -f dry_run=true` (optionally `-f tag=v1.0.0-rc.1`, which must match the checked-out versions). With no tag input a branch dry run uses its current version, including `0.0.0`. It skips the `release` job and keeps the assets as the `release-assets` workflow artifact for 14 days. Publishing from `workflow_dispatch` (`dry_run=false`) must run on the tag itself; neither dispatch mode creates a tag.

The optional Linux arm64 desktop row needs a supported runner and account quota: set the repository variable `ARISE_DESKTOP_ARM64` to `true` only after confirming access to `ubuntu-22.04-arm`. Once enabled it is a required build, not a silently ignored failure. Linux arm64 CLI cross-compilation is always included.

All actions in CI/release are pinned to full commit SHAs; Bun installs are frozen and Cargo build/check commands are locked. Tests run on Linux and macOS. `macos-15` replaces the retired `macos-14` runner; `macos-15-intel` is a supported Intel label in [GitHub's runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).

The current repository is private and personally owned. GitHub artifact attestations for private repositories require eligible Enterprise organization support; this workflow conservatively disables provenance for all private repositories, grants no attestation permissions to build/checksum jobs, and records the limitation in the job summary and release notes. Public builds require provenance to succeed before publishing. Checksum verification alone does not authenticate the publisher. See [GitHub artifact attestations](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds). Anonymous installer URLs do not work while private; use authenticated `gh release download` or build from an authenticated checkout.

CycloneDX SBOMs and cosign signatures remain deferred pending a reviewed generator for both lockfiles and a signing policy that does not expose private repository metadata in a public transparency log. No signature verification is claimed. GUI cold-start latency (<5 seconds), clean-machine desktop interaction and a numeric dashboard-size budget remain pending; headless sidecar health is not evidence of GUI latency. These limitations do not block the approved private RC and are disclosed rather than claimed complete. Existing daemon startup/RSS/binary budgets are enforced unchanged. Follow the [release validation checklist](release-checklist.md) for publication and subsequent validation; public stable-release requirements remain unchanged.

## Operations and development

Use `arise doctor` for health, `arise stop --all` for global STOP and `arise resume` to clear it. See [Recovery](recovery.md). Logs are JSON lines; metrics are available in JSON or Prometheus format through the authenticated API. Optional `observability.otlp` exports traces; restart after changing exporter settings.

Report vulnerabilities as described in [SECURITY.md](../SECURITY.md). Before contributing, run `bun run check` and `bun run denylist`. The check includes lint (Biome plus the `scripts/rules.ts` checks), format, types, unused-code analysis, schema/API consistency, tests, coverage and build. Git hooks check staged denylist content, lint, format, types and Conventional Commit messages. The local `~/.arise/denylist.txt` remains private; CI uses `ARISE_DENYLIST`. Line coverage floors are fixed per package with no exceptions: core 80, sdk 90 and every other package (cli and dashboard included) 60; `bun run coverage` enforces them after `bun run test:coverage`. Do not put secrets or user registries in the source tree.

### Pre-public history gate

`bun run denylist` only checks the current tree. Git history is published as it is when a repository becomes public, so run `bun run denylist:history` (`bun scripts/denylist.ts --history`) in a full clone, on a machine that has `~/.arise/denylist.txt` or `ARISE_DENYLIST`, before changing visibility. It is not part of `bun run check`: it reads every blob reachable from `git rev-list --all` and depends on repository history rather than the working tree.

It scans file contents of every reachable blob, every path that ever existed, ref names, and commit metadata (author and committer names and emails, messages and trailers). Findings print as `<commit>:<path>:<line>` or `commit <sha> <field>` plus the pattern number from the denylist, never the pattern text. Any finding, including a forbidden path such as `shadows/` that was tracked at any point, exits non-zero.

It also prints information that needs no patterns: the distinct author and committer identities, blobs larger than 1 MB, internal paths (`docs/refactor/**`, `unit-test-review.md`, `skills/**`), and absolute local paths such as `/Users/<name>/` or `/home/<name>/` (generic names like `runner` are ignored). These sections do not fail the run; add `--strict` to exit non-zero when any of the last three is present. Identities are listed for review and never fail.

Refs under `refs/pull/*` are scanned only if they exist in the clone. Do not rewrite history in response to a finding without an explicit decision.
