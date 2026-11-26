# arise

arise is a local daemon that runs durable pipelines of AI agents, scripts, approvals and event-driven waits. A request becomes a quest: one run of a YAML pipeline that survives restarts, can pause for a human decision and leaves a full event timeline. You drive it from a dashboard, a CLI, an HTTP API, an MCP server or chat channels, and extend it with your own scripts, skills, tools and packs instead of changing arise itself.

## Prerequisites

- `git`.
- [Bun](https://bun.sh) 1.4+ to run from source (not needed for a prebuilt binary).
- The [OpenCode](https://opencode.ai) CLI 2.3.0 on `PATH` for agents with `runtime: opencode`. arise starts its own isolated OpenCode server and never reads your personal OpenCode logins, so run `arise login` once the daemon is up or export provider API keys (for example `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) for the daemon. Without OpenCode, agents can use `runtime: llm` with an OpenAI-compatible provider; see [Setup](docs/setup.md).
- Optional: `cloudflared` for `ARISE_TUNNEL=quick`, which exposes only the webhook listener.

## Install

### From source

```bash
git clone https://github.com/Fbin243/arise.git
cd arise
bun install --frozen-lockfile
bun run build
cd packages/cli
bun link
```

Run `bun install --frozen-lockfile` again after every `git pull`.

### Binary

Prebuilt binaries are attached to [GitHub releases](https://github.com/Fbin243/arise/releases) as `arise-<version>-<os>-<arch>.tar.gz` for `darwin-arm64`, `darwin-x64`, `linux-x64` and `linux-arm64`, together with `SHA256SUMS`. The single `arise` executable is both the CLI and the daemon.

Install script (CLI only). Download it, read it, then run it; it checks the tarball against `SHA256SUMS` before installing to `~/.local/bin`:

```bash
curl -fsSLO https://raw.githubusercontent.com/Fbin243/arise/main/scripts/install.sh
sh install.sh
```

`ARISE_VERSION=1.0.0` installs a specific version (the default is the latest release, which never is a release candidate, so pass `ARISE_VERSION=1.0.0-rc.1` for one), and `ARISE_INSTALL_DIR` changes the target directory.

Manual install:

```bash
curl -fsSLO https://github.com/Fbin243/arise/releases/download/v1.0.0/arise-1.0.0-linux-x64.tar.gz
curl -fsSLO https://github.com/Fbin243/arise/releases/download/v1.0.0/SHA256SUMS
sha256sum --ignore-missing -c SHA256SUMS
tar -xzf arise-1.0.0-linux-x64.tar.gz
install arise-1.0.0-linux-x64/arise ~/.local/bin/arise
```

On macOS use `grep '  arise-1.0.0-darwin-arm64.tar.gz$' SHA256SUMS | shasum -a 256 -c`. Checksums detect corruption, not publisher identity. Public-repository builds also generate provenance: `gh attestation verify <file> --repo Fbin243/arise`. Private-repository builds skip attestations explicitly; no cosign signatures or SBOM are produced yet.

The repository is currently private: anonymous raw URLs and release downloads do not work, and the installer does not implement GitHub authentication. Until public releases are available, use an authenticated checkout and build from source, or download assets with `gh release download <tag> --repo Fbin243/arise` after `gh auth login`, verify `SHA256SUMS`, and install manually. `ARISE_RELEASE_BASE` can point the installer at a trusted mirror (`<base>/v<version>/<asset>`); set `ARISE_VERSION` when using a mirror. No release is implied by these example version numbers.

### Desktop app

The desktop app (macOS and Linux) is an additional way to run arise: it starts or attaches to the daemon, signs you in and keeps a tray icon. It is not required and does not replace the web dashboard, which the daemon always serves at `http://127.0.0.1:7777`. Releases include a `.dmg` for macOS (Apple silicon and Intel), an AppImage and a `.deb` for Linux x64. The bundles are unsigned, so the first launch needs an extra step; see [Desktop app](docs/desktop.md) for install, how to open an unsigned app and troubleshooting.

## Using the dashboard

There are two ways, and you can use both at once:

- **Web:** run `arise daemon`, then `arise dashboard` prints a single-use login link for `http://127.0.0.1:7777`. Open it in any browser.
- **Desktop app:** open Arise. It needs no link; the tray item **Open in Browser** opens the same dashboard in your browser.

## Quickstart

```bash
arise daemon
```

In another terminal:

```bash
arise doctor
arise login
arise init
arise repo add /path/to/project
arise route test "add a health endpoint"
arise quest "add a health endpoint" --repo /path/to/project
arise status
arise dashboard
```

`arise init` writes a starter config with `routes:` that send requests to a pipeline; without a matching route a request is rejected with the list of available pipelines, and `arise quest --pipeline <id>` skips routing. `arise dashboard` prints a single-use login link, valid for two minutes, for the dashboard at `http://127.0.0.1:7777`. Follow a quest with `arise show <id>` and answer it with `arise approve`, `arise answer`, `arise feedback`, `arise steer`, `arise reject` or `arise decide`. `arise stop --all` sets the global STOP and `arise resume` clears it.

## Concepts

- **Agents**: named roles bound to a model and a runtime: `opencode` (agentic coding with enforced permissions), `llm` (a plain model call against an OpenAI-compatible provider) or `acp` (an Agent Client Protocol process). The built-in code integration ships `planner`, `implementer`, `researcher`, `reviewer` and `ci-fixer`.
- **Pipelines**: YAML graphs of steps (agents, scripts, approvals, child pipelines, waits) with loops, retries and revision cycles. A quest is one run.
- **Channels**: where notifications and interactive questions go: the log, Telegram, or your own script.
- **Routes**: ordered rules in `config.yaml` that choose the pipeline for a request. Every start of work, from the CLI, API, dashboard, chat, webhook, cron or watcher, goes through `POST /api/requests` and the routes.
- **Triggers, webhooks, cron and watchers**: start or resume quests from events: signed webhook ingress, scheduled jobs, and watchers that poll or listen to external sources.
- **Scripts**: executables in `~/.arise/scripts` or a project's `.arise/scripts` that receive JSON on stdin; this is how user-defined behaviour is added. arise never loads user code into the daemon.
- **Skills, tools and MCPs**: reusable instructions, commands and Model Context Protocol servers that agents and steps can use.
- **Packs**: versioned bundles of configuration and scripts, installed after review.

Details: [Configuration](docs/config.md), [Scripts and automation](docs/scripts.md), [Architecture](docs/architecture.md).

## Packs

```bash
arise pack add github:Fbin243/arise-packs/support-triage@v1.0.2
arise pack list
arise pack search
```

A pack is inspected and its scripts, permissions and required environment are shown before anything is installed. See [Packs](docs/packs.md).

## Packages

| Package | Purpose |
| --- | --- |
| `@arise/sdk` | Extension contract: plugin APIs, adapter ports and the script protocol. See [its README](packages/sdk/README.md). |
| `@arise/core` | Generic execution engine, registries, events, jobs, recovery and the SQLite store. |
| `@arise/adapters` | Runtime and process implementations: OpenCode, LLM, ACP, scripts, shell, scratch directories. |
| `@arise/builtins` | Statically registered integrations (code, router, GitHub, Telegram) and their bundled assets. |
| `@arise/client` | Typed HTTP client and event stream for the daemon API. |
| `@arise/server` | The daemon: composition root, HTTP API, webhook listener and infrastructure. |
| `@arise/cli` | The `arise` command. |
| `@arise/mcp` | A stdio MCP server that exposes the daemon to MCP clients. |
| `@arise/dashboard` | The React dashboard served by the daemon. |

## Security

arise is a single-user tool. Read [SECURITY.md](SECURITY.md) for the threat model and how to report a vulnerability.

- There is no OS sandbox. Scripts, shell steps, hooks and agents run with the authority of the user who started the daemon. Install only packs and scripts you trust, and run arise only on repositories you trust.
- Pack permissions are declarative: they describe what a pack says it needs and are shown for review, but they are not enforced.
- Delivery is at least once. After a crash or a retry a step can run again, so side effects must be idempotent.
- The API token is all-powerful: there is no role-based access control and no per-user identity. Anyone who holds it can start agents and shell steps. The main listener binds loopback by default; never expose it to an untrusted network.
- Approvals are not bound to an identity or to a commit SHA: whoever can call the API can approve, and an approval does not pin the code that was reviewed.

## Privacy

arise has no telemetry. It makes no network calls to its authors. The only network traffic is what you configure: model providers, GitHub, chat channels, pack sources, webhooks and the optional tunnel.

## Documentation

[Setup](docs/setup.md) · [Desktop app](docs/desktop.md) · [Configuration](docs/config.md) · [Scripts](docs/scripts.md) · [HTTP API](docs/api.md) · [Recovery](docs/recovery.md) · [Architecture](docs/architecture.md) · [Packs](docs/packs.md) · [Recipe: Microsoft Teams](docs/recipes/teams.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

Examples live in `examples/arise/` and `examples/packs/`.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
