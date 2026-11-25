# Arise

Arise runs durable YAML pipelines with agents, scripts, approvals and event-driven waits. A quest is one pipeline run. Manage quests and configuration through the dashboard, CLI, HTTP API or stdio MCP server.

Domain workflows ship as built-in integrations and packs. Your own configuration and executable scripts live in `~/.arise/` or a project's `.arise/`, not in the source tree.

## Start

Requires [Bun](https://bun.sh) 1.4+ and [OpenCode](https://opencode.ai).

```bash
bun install --frozen-lockfile
bun run build
cd packages/cli
bun link
arise daemon
```

In another terminal:

```bash
arise dashboard
arise repo add /path/to/project
arise quest "add a health endpoint" --repo /path/to/project
arise status
```

`arise quest` needs a route: it sends a request that `routes:` in `config.yaml` resolves to a pipeline, and without a matching route the request is rejected with the list of available pipelines. `arise init` writes a starter, `arise quest --pipeline <id>` skips routing, and `arise route test "<text>"` shows where a request would go without starting anything; see [Routes](docs/config.md#routes).

`arise dashboard` prints a single-use login link valid for two minutes. The API and dashboard bind to loopback port `7777`; the separate webhook listener defaults to `7778`. API clients authenticate with a bearer token; browser sessions use an HttpOnly cookie. A quick tunnel exposes only webhook ingress.

## Quest controls

```bash
arise show <id>
arise decide <id> approve
arise message <id> "narrow the scope"
arise restart <id>
arise stop <id>
arise doctor
```

`--from-start` on restart reruns the whole pipeline. `approve`, `answer`, `feedback`, `steer`, `reject` and `retry` are convenience commands. `arise stop --all` sets the global STOP; `arise resume` clears it.

## Guides

- [Setup, credentials and storage](docs/setup.md)
- [Configuration and pipeline schema](docs/config.md)
- [Scripts and automation](docs/scripts.md)
- [HTTP API](docs/api.md)
- [Recovery](docs/recovery.md)
- [Architecture](docs/architecture.md)
- [Packs](docs/packs.md)
- [Recipe: Microsoft Teams](docs/recipes/teams.md)

Examples live in `examples/arise/` and `examples/packs/`. Run `bun run check` and `bun run denylist` before contributing.
