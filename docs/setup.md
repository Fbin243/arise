# Setup

## Install

```bash
pnpm install
pnpm -r build
cd packages/cli && npm link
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
