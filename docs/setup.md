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

Arise is a generic pipeline platform. The repo ships generic defaults only (`defaults/`: bots, the `code-quest` pipeline, tools, watchers). Everything you define lives outside the arise source tree.

`~/.arise/` (mode 700; override with `ARISE_HOME`):

| Path           | Content                                                                   |
| -------------- | ------------------------------------------------------------------------- |
| `config.yaml`  | global config: limits, merge policy, plan mode, notify, plugins           |
| `.env`         | secrets (mode 600), see `.env.example`; never returned in full by the API |
| `bots/`        | `<id>.yaml` agent definitions plus optional `<id>.md` system prompt       |
| `skills/`      | `<id>/SKILL.md` folders, same layout OpenCode uses                        |
| `tools/`       | `<id>.yaml` shell or script tools                                         |
| `mcps/`        | `<id>.yaml` MCP servers (stdio or HTTP/SSE); env referenced by name only  |
| `watchers/`    | `<id>.yaml` step-level waits (CI status, review comments, deploy status)  |
| `pipelines/`   | `<id>.yaml` pipeline DAGs                                                 |
| `triggers/`    | pipeline start conditions (webhook, schedule, manual, inbound message)    |
| `logs/`        | daemon and engine logs                                                    |
| `denylist.txt` | names that must never appear in the arise repo (mode 600), see below      |

The daemon also keeps its state here: `arise.db`, `opencode.db`, `worktrees/`, `models.json` and the `STOP` file.

### Project overrides

Any registry folder above, plus `config.yaml`, can also live in `<project>/.arise/` of a managed repository. See `examples/config.yaml`; every key has a default.

### Resolution order

Last wins, by id:

1. `defaults/` in the arise repo (`builtin`)
2. `~/.arise/` (`user`)
3. `<project>/.arise/` (`project`)

Built-in entries can be disabled or overridden but not deleted. The dashboard and the API write only to `~/.arise/` or the project's `.arise/`, never into the arise source tree.

## Dashboard

The dashboard is a management console: Quests (Kanban), Pipelines, Bots, Skills, MCP, Tools, Watchers, Sessions, Analytics, Logs, Schedules, Config, Keys and Plugins. Every registry tab reads and writes the same files listed above, with validation and hot reload.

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

Before the implementer writes code, the planner plans with you. `plan.mode` in `config.yaml`:

- `auto` (default): asks only when the task is ambiguous, then proposes a plan.
- `grill`: always asks at least one round of numbered questions, each with a recommended answer.
- `direct`: no questions and no plan approval.

Override per quest with `arise quest --grill "..."` or `--direct "..."`. Answer with `arise answer <id> "..."` (`"yes all"` accepts every recommendation, shorthand such as `"1B; 2A; 3: my own text"` works too), review with `arise show <id>`, then `arise approve <id>` or `arise feedback <id> "..."`.

## Secrets

`GITHUB_TOKEN` falls back to `gh auth token`. Models run through the provider login stored in OpenCode (`opencode auth login`, or `arise login`). `ARISE_WEBHOOK_SECRET` is generated on first start if missing.

## Webhooks

By default the daemon starts a cloudflared quick tunnel and re-registers each repo's GitHub webhook whenever the URL changes. Only `/webhooks/github` is meant for external traffic. Set `ARISE_TUNNEL=off` to rely on the periodic reconcile alone.

## Models

`arise model [--available]`, `arise model <bot|all> <provider/model>`, `arise model reset`. Overrides are stored in `~/.arise/models.json` and apply from the next agent run.

## Plugins

Integrations such as Telegram are plugins that talk to the daemon only through the `AriseHost` contract in `@arise/core`. Manage them with `arise plugin list|enable|disable <name>`; settings persist in `~/.arise/config.yaml` under `plugins`. A plugin without a stored setting starts when its required environment variables are present.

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
