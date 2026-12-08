<p align="center">
  <img src="packages/dashboard/public/mark.svg" alt="arise logo" width="80" height="80">
</p>

<h1 align="center">arise</h1>

<p align="center">Durable pipelines for agents, scripts and human decisions.</p>

arise is a local daemon for durable pipelines of AI agents, scripts, approvals and event-driven waits. Each run is a **quest**: it survives restarts, can wait for a human decision and records an event timeline.

Use the web dashboard, CLI, HTTP API, MCP server or chat channels. Extend arise with YAML configuration, scripts and reviewed packs.

![Illustrated overview of arise: combine agents and scripts, wait for approvals and events, and keep a durable quest timeline.](docs/images/arise-overview.svg)

## Prerequisites

macOS or Linux; Windows is not supported. Prebuilt CLI and desktop bundles need neither Bun nor a source checkout. Source installs need [Bun](https://bun.sh) 1.4+; repository workflows need Git.

An agent runtime is required for installation; [OpenCode](https://opencode.ai) is recommended and currently the only supported runtime. Arise pins OpenCode to the exact `@opencode/client` dependency, in one user-level installation shared by all projects and instances, separate from your personal `opencode` on `PATH`. A model provider must be configured separately. Script interpreters have their own [requirements](docs/setup.md#requirements).

## Install

Choose an installation path in [Setup](docs/setup.md#install-and-run). **The repository is private:** release downloads require an account with access. The prerelease `v1.0.0-rc.1` was published on 2026-11-26.

### Binary

Download a CLI archive for macOS or Linux, arm64 or x64, with authenticated `gh release download`; [verify and install it](docs/setup.md#binary). One `arise` executable contains both CLI and daemon.

### Desktop app

Install a macOS DMG or Linux x64 AppImage/deb from the release. The app starts or attaches to the same daemon and keeps a tray icon. Builds are not publisher-signed or notarized; follow the [desktop installation instructions](docs/desktop.md).

### From source

```bash
git clone https://github.com/Fbin243/arise.git
cd arise
bun install --frozen-lockfile
bun run runtime:install
bun run build
cd packages/cli
bun link
cd ../..
```

Clone with Git credentials that have repository access. Keep the checkout: packages run from source; the build produces the dashboard. See [source setup](docs/setup.md#from-source) for updates and `PATH`.

## Quickstart

```bash
arise daemon
```

Keep it running. In another terminal:

```bash
arise dashboard
```

Try the [local first quest](docs/setup.md#first-local-quest) without an agent, or follow [model setup](docs/setup.md#connect-a-provider-and-choose-a-model) to authenticate and choose a model for agent work. `arise login` lists providers rather than connecting one by itself; `arise model` lists available models.

For an external agent, start with the [single setup guide](docs/agent-setup.md), pinned to the same reviewed commit/release as the installation. Private raw links may return 404: use an already authenticated checkout or `gh api`, or attach a reviewed copy of the guide. Never share a credential-bearing URL. The guide distinguishes implemented source capabilities from unverified published binaries and client adapters.

## Using the dashboard

`arise dashboard` prints a single-use login link, valid for two minutes, for `http://127.0.0.1:7777` by default. The desktop app signs in for you; its **Open in Browser** tray item opens a browser session on the same dashboard.

## Concepts

Agents are named roles bound to models and runtimes. Pipelines connect steps; routes choose a pipeline for each request. Channels deliver notifications and questions. Webhooks, cron and watchers start or resume work from events. [Configuration](docs/config.md) defines these concepts; [Scripts](docs/scripts.md) explains extension through executables, skills, tools and MCP servers.

## Packs

Packs bundle configuration and scripts. `arise pack add <source>` shows scripts, declared permissions and required environment for review before installation. See [Packs](docs/packs.md) and the samples in `examples/packs/`.

## Packages

See [Architecture](docs/architecture.md) for package responsibilities and the [SDK README](packages/sdk/README.md) for the extension contract.

## Security

arise is a single-user tool. Read [SECURITY.md](SECURITY.md) for the threat model and how to report a vulnerability.

- There is no OS sandbox. Scripts, shell steps, hooks and agents run with the authority of the user who started the daemon. Install only packs and scripts you trust, and run arise only on repositories you trust.
- Pack permissions are declarative: they describe what a pack says it needs and are shown for review, but they are not enforced.
- Delivery is at least once. After a crash or a retry a step can run again, so side effects must be idempotent.
- The API token is all-powerful: there is no role-based access control and no per-user identity. Anyone who holds it can start agents and shell steps. The main listener binds loopback by default; never expose it to an untrusted network.
- Approvals are not bound to an identity or to a commit SHA: whoever can call the API can approve, and an approval does not pin the code that was reviewed.

## Privacy

arise sends no usage telemetry to its authors. Configured model providers, integrations, pack downloads, webhooks, optional tunnels and optional OTLP trace export can use the network.

## Documentation

[Setup](docs/setup.md) · [Desktop app](docs/desktop.md) · [Configuration](docs/config.md) · [Glossary](docs/glossary.md) · [Scripts](docs/scripts.md) · [HTTP API](docs/api.md) · [Recovery](docs/recovery.md) · [Architecture](docs/architecture.md) · [Packs](docs/packs.md) · [Recipe: Microsoft Teams](docs/recipes/teams.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

Examples live in `examples/arise/` and `examples/packs/`.

## License

MIT. See [LICENSE](LICENSE). Third-party notices are in [NOTICE](NOTICE).
