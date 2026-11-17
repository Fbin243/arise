# Setup

## Install

Requires [Bun](https://bun.sh) 1.4+.

```bash
bun install
bun run build
cd packages/cli && bun link
```

## Machine data

Everything lives in `~/.arise/` (mode 700): `arise.db`, `opencode.db`, `worktrees/`, `STOP`, and `.env` (mode 600).

## Secrets (`~/.arise/.env`)

See `.env.example`. `GITHUB_TOKEN` falls back to `gh auth token`. Models run through the Anthropic login stored in OpenCode (`opencode auth login`); no API key is needed.
`ARISE_WEBHOOK_SECRET` is generated on first start if missing.

## Run

```bash
arise daemon
arise repo add /path/to/project
arise quest "add a health endpoint" --repo /path/to/project
arise status
```

Dashboard: http://127.0.0.1:7777 (loopback only).

## Planning with questions

Before igris writes code, bellion plans with you. `plan.mode` in `.arise/config.yaml`:

- `auto` (default): bellion asks only when the task is ambiguous, then proposes a plan.
- `grill`: bellion always asks at least one round of numbered questions, each with a recommended answer.
- `direct`: no questions and no plan approval.

Override per quest with `arise quest --grill "..."` or `--direct "..."`. While a quest waits, answer with `arise answer <id> "..."` (`"yes all"` accepts every recommendation), the dashboard form, or a Telegram reply. Every question comes with lettered options and a recommended one; the dashboard shows them as radio buttons plus a "Type your own answer" field. From the CLI or a Telegram reply use shorthand such as `"1B; 2A; 3: my own text"` (unanswered questions take the recommendation). Review the plan with `arise show <id>`, then `arise approve <id>`, or request changes with `arise feedback <id> "..."`. Limits: `plan.maxQuestionRounds` (5) and `plan.maxRevisionRounds` (3). Time spent waiting does not count toward `limits.maxMinutes`. Quests waiting for you survive daemon restarts.

## Project config

Add `.arise/config.yaml` to each project; see `examples/config.yaml`. Every key has a default.

## Webhooks

By default the daemon starts a cloudflared quick tunnel and re-registers each repo's GitHub webhook whenever the URL changes. Only `/webhooks/github` is meant for external traffic. Set `ARISE_TUNNEL=off` to rely on the 10-minute reconcile alone.

## GitHub App `arise-bot` (optional, for check runs and a distinct bot identity)

1. GitHub → Settings → Developer settings → GitHub Apps → New.
2. Permissions: Contents RW, Pull requests RW, Issues RW, Commit statuses RW, Checks RW, Deployments R.
3. Install on the repos arise should manage and put the credentials in `~/.arise/.env`.

## Telegram

1. Create a bot with @BotFather and copy the token into `ARISE_TELEGRAM_TOKEN`.
2. Message the bot once, read your chat id from `https://api.telegram.org/bot<token>/getUpdates`, and set `ARISE_TELEGRAM_CHAT_ID`.
   The bot only reacts to that chat id.

## Docker

```bash
docker compose up -d
```

Mount repositories under `./workspaces` and register them with `arise repo add /workspaces/<name>`.

## Emergency stop

`arise stop --all` (or `touch ~/.arise/STOP`) halts every pipeline at its next guard; `arise resume` clears it.

## Telegram control

With `ARISE_TELEGRAM_TOKEN` and `ARISE_TELEGRAM_CHAT_ID` set in `~/.arise/.env`, the bot accepts commands only from that chat:

- `/quest [--grill|--direct] [--repo name] <prompt>`, `/status`, `/show <id>`, `/repos`
- `/approve <id>`, `/reject <id>`, `/retry <id>`, `/stop [id|all]`, `/resume`
- `/answer <id> <text>`, `/feedback <id> <text>`, `/steer <id> <text>`
- Replying to any `[id]` message answers questions or requests plan changes.

Each quest gets one progress message that is edited in place as stage changes, agent output, verification, CI and merge events arrive.

## Plugins

Integrations such as Telegram are plugins that talk to the daemon only through the `AriseHost` contract in `@arise/core`. Manage them with `arise plugin list`, `arise plugin enable <name>` and `arise plugin disable <name>`; changes apply live and persist in `~/.arise/config.yaml` under `plugins`. A plugin without a stored setting starts automatically when its required environment variables are present. A failing plugin is logged and skipped without stopping the daemon.

## Live agent activity

The daemon subscribes to the OpenCode service event stream and keeps the last 200 tool calls and agent messages per quest in memory. The dashboard quest panel shows them under "Live" (`GET /api/quests/:id/activity` plus `activity` events on `/api/events`). Plugins receive them through `host.activity()` and `host.onActivity()`; the Telegram plugin appends the latest lines to each quest's progress message.

## Telegram buttons

Grill questions arrive with one row of option buttons per question (`1A 1B 1C 1✍️`, recommended marked with a star). Tapping selects, `✍️` asks you to reply with a custom answer, and "Send answers" submits the shorthand (unselected questions take the recommendation). The per-quest progress message shows the live log in an expandable quote with `◀ ▶` paging and a `logs` button; `/logs <id>` sends the full log as a file.

## Models and providers

- Telegram: `/models` lists usable models, `/model` shows each agent's model with buttons (agent, provider, model), `/model <agent|all> <provider/model>` sets one directly, `/model reset` returns to config. `/login` lists providers; OAuth providers give a sign-in link (paste the code back if asked), API-key providers ask for the key as the next message and the bot deletes it. `/login <provider> <key>` works for any provider. Login only works in a private chat.
- CLI: `arise model [--available]`, `arise model <agent|all> <provider/model>`, `arise model reset`, `arise login [provider] [--key KEY]`.
- Dashboard: the Models button opens a panel to change each agent's model and connect providers.
- Overrides are stored in `~/.arise/models.json`, apply to every repo from the next agent run, and never touch `.arise/config.yaml`.

## MCP server (control arise from another agent)

`packages/mcp` is a stdio MCP server, a thin client of the daemon API (`ARISE_PORT`, default 7777). Any MCP client, such as Hermes Agent, can attach it to start quests, answer planning questions, approve plans and merges, read logs, stop or resume.

```yaml
mcp_servers:
  arise:
    command: bun
    args: [/path/to/arise/packages/mcp/src/main.ts]
```

Tools: `arise_status`, `arise_repos`, `arise_show`, `arise_logs`, `arise_models`, `arise_worktrees`, `arise_start_quest`, `arise_answer`, `arise_feedback`, `arise_steer`, `arise_approve`, `arise_reject`, `arise_stop`, `arise_retry`, `arise_stop_all`, `arise_resume`, `arise_set_model`. Provider login and secrets are deliberately not exposed. Merge policy, budgets and protected paths stay enforced by the daemon regardless of the caller.
