# Setup

## Install

Requires [Bun](https://bun.sh) 1.4+ and the [OpenCode](https://opencode.ai) CLI.

```bash
bun install
bun run build
cd packages/cli && bun link
```

Packages run from `src`; only the dashboard is built. `bun install` also installs the git pre-commit hook (`simple-git-hooks`).

## Run

```bash
arise daemon
arise repo add /path/to/project
arise quest "add a health endpoint" --repo /path/to/project
arise status
```

Dashboard: http://127.0.0.1:7777 (loopback only; the port follows `ARISE_PORT`).

## Where your data lives

Arise is a generic pipeline platform. The repo ships generic data in `defaults/` and the bundled extensions in `extensions/` (bots, the `code-quest` pipeline, a GitHub webhook). Everything you define lives outside the arise source tree.

`~/.arise/` (mode 700; override with `ARISE_HOME`):

| Path           | Content                                                                    |
| -------------- | -------------------------------------------------------------------------- |
| `config.yaml`  | global config: limits, workspace, notify, `extensions.<id>` settings       |
| `.env`         | secrets (mode 600), see `.env.example`; never returned in full by the API  |
| `bots/`        | `<id>.yaml` agent definitions plus optional `<id>.md` system prompt        |
| `skills/`      | `<id>/SKILL.md` folders, same layout OpenCode uses                         |
| `tools/`       | `<id>.yaml` shell or script tools                                          |
| `mcps/`        | `<id>.yaml` MCP servers (stdio or HTTP/SSE); env referenced by name only   |
| `cron/`        | `<id>.yaml` cron jobs (scheduled or manual pipeline, agent and probe runs) |
| `webhooks/`    | `<id>.yaml` inbound webhook routes (`POST /hooks/<id>`)                    |
| `extensions/`  | `<id>/index.ts` TypeScript extensions, validated at load                   |
| `pipelines/`   | `<id>.yaml` pipeline DAGs                                                  |
| `logs/`        | daemon and engine logs                                                     |
| `denylist.txt` | names that must never appear in the arise repo (mode 600), see below       |

The daemon also keeps its state here: `arise.db`, `opencode.db`, `worktrees/`, `models.json` and the `STOP` file.

### Project overrides

Any registry folder above, plus `config.yaml`, can also live in `<project>/.arise/` of a managed repository. See `examples/config.yaml`; every key has a default.

### Resolution order

Last wins, by id:

1. `defaults/` in the arise repo and the registry folders inside active extensions (`builtin`)
2. `~/.arise/` (`user`)
3. `<project>/.arise/` (`project`)

Built-in entries can be disabled or overridden but not deleted. The dashboard and the API write only to `~/.arise/` or the project's `.arise/`, never into the arise source tree.

## Dashboard

The dashboard is a management console: Quests (Kanban), Pipelines, Cron, Webhooks, Bots, Skills, MCP, Tools, Extensions, Sessions, Analytics, Logs, Config, Keys and Settings. Every registry tab reads and writes the same files listed above, with validation and hot reload.

## Importing existing skills

Copy `SKILL.md` folders from another location into `~/.arise/skills/`:

```bash
arise skills import /path/to/skills --dry-run
arise skills import /path/to/skills
```

Every subfolder that contains `SKILL.md` is copied recursively. References to the old arise layout are rewritten during the copy, and every rewrite is printed with its `file:line`, the line before and the line after:

- `.opencode/skills/<id>/…` becomes `~/.arise/skills/<id>/…`
- `shadows/<name>/skills/…` becomes `~/.arise/skills/…`, other `shadows/<name>/…` paths become `~/.arise/…`
- `arise inventory` becomes `arise skills`; `--shadow <name>` flags are removed

Lines that still call dropped commands (`arise chronicle`, `arise watch`, …) are listed under `review` and left unchanged. Existing skills are skipped unless `--force` is given; `--dest <dir>` picks another destination.

## Denylist

`~/.arise/denylist.txt` holds one case-insensitive pattern per line (`#` lines are comments): company names, internal hosts, user names. It stays on your machine.

- `bun run denylist` scans every tracked path and file for those patterns and rejects tracked `shadows/`, `local/`, `*.local.yaml` and `.arise/` files other than `.arise/config.yaml`.
- The pre-commit hook runs the same check on staged content (`bun scripts/denylist.ts --staged`).
- CI runs it with patterns from the `ARISE_DENYLIST` repository secret (comma or newline separated).

Findings print `file:line` and the pattern number, never the pattern itself. Without a denylist only the path rules apply.

## Planning with questions

The bundled `code` extension adds the `code.plan` step. Its `extensions.code.plan.mode` setting in `config.yaml`:

- `auto` (default): asks only when the task is ambiguous, then proposes a plan.
- `grill`: always asks at least one round of numbered questions, each with a recommended answer.
- `direct`: no questions and no plan approval.

Override per quest with `arise quest --grill "..."` or `--direct "..."` (this seeds the quest fact `plan.mode`). Answer with `arise answer <id> "..."` (`"yes all"` accepts every recommendation, shorthand such as `"1B; 2A; 3: my own text"` works too), review with `arise show <id>`, then `arise approve <id>` or `arise feedback <id> "..."`.

## Secrets

`GITHUB_TOKEN` falls back to `gh auth token`. Models run through the provider login stored in OpenCode (`opencode auth login`, or `arise login`). `ARISE_WEBHOOK_SECRET` is generated on first start if missing.

## Webhooks

Inbound webhooks are registry entries (`webhooks/<id>.yaml`) served at `POST /hooks/<id>`. The bundled github extension ships the `github` webhook (secret `ARISE_WEBHOOK_SECRET`), and by default the daemon starts a cloudflared quick tunnel; the github extension re-registers each repo's GitHub webhook whenever the URL changes. Set `ARISE_TUNNEL=off` to rely on polling alone: waiting steps with a `poll` keep working without any tunnel. Only `/hooks/*` is meant for external traffic. See `examples/webhooks/github.yaml` for starting a quest from a labelled issue.

## Cron

Cron jobs (`cron/<id>.yaml`) replace watchers and schedule triggers. `enabled` switches scheduled running; "Run now" (dashboard, `arise cron run <id>`) always works. A job without `schedule` runs only manually or from a webhook. Schedules are cron expressions, `every 2h` or `once 2026-01-01T09:00:00Z`. An overlapping run is recorded as `skipped` (`concurrency: skip`); runs missed while the daemon was down are not replayed unless `catchUp: true`. History is kept per job (`arise cron history <id>`). See `examples/cron/`.

## Models

`arise model [--available]`, `arise model <bot|all> <provider/model>`, `arise model reset`. Overrides are stored in `~/.arise/models.json` and apply from the next agent run.

## Extensions

Integrations are extensions: TypeScript modules that export `extension = defineExtension({...})` from `@arise/sdk` and are loaded in-process. Load order, later wins by id: `extensions/` in the repo (bundled: `code`, `github`, `telegram`), `~/.arise/extensions/<id>/index.ts`, `<project>/.arise/extensions/<id>/index.ts`. An extension that fails validation is disabled with its problems listed and never stops the daemon; pipelines that use its steps, probes or events are then rejected with a clear message. Manage them with `arise extension list|enable|disable <id>` or the Extensions tab; settings live under `extensions.<id>` in `config.yaml`. See `docs/extensions.md`.

Telegram: create a bot with @BotFather, set `ARISE_TELEGRAM_TOKEN` and `ARISE_TELEGRAM_CHAT_ID` in `~/.arise/.env`. The bot only reacts to that chat.

## MCP server

`packages/mcp` is a stdio MCP server and a thin client of the daemon API, so another agent can start quests, answer questions, approve and stop.

```yaml
mcp_servers:
  arise:
    command: bun
    args: [/path/to/arise/packages/mcp/src/main.ts]
```

## Docker

```bash
docker compose up -d
```

Mount repositories under `./workspaces` and register them with `arise repo add /workspaces/<name>`.

## Emergency stop

`arise stop --all` (or `touch ~/.arise/STOP`) halts every pipeline at its next guard; `arise resume` clears it.
