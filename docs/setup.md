# Setup

## Upgrade and rollback

Before applying pending schema migrations to an existing database, arise creates a consistent SQLite backup beside it: `arise.db.bak-<schema-index>-<timestamp>-<unique-id>`. The daemon logs the backup path, and only the five most recent automatic backups are kept. Fresh and in-memory databases, and databases already at the current schema, are not backed up.

If backup creation fails, startup stops before applying migrations. A database with a newer schema is also refused: upgrade arise or restore a compatible backup. To roll back, stop the daemon, preserve the current database and its `-wal`/`-shm` files elsewhere, then copy a compatible backup to `arise.db` with no stale sidecar files alongside it. Restart using the matching binary. Restoring a backup discards changes made after that backup.

## Install

Requires [Bun](https://bun.sh) 1.4+ and the [OpenCode](https://opencode.ai) CLI.

```bash
bun install
bun run build
cd packages/cli && bun link
```

Packages run from `src`; only the dashboard is built. `bun install` also installs the git hooks (`simple-git-hooks`): pre-commit (denylist, lint, format, typecheck) and commit-msg (Conventional Commits; it warns when a `fix:` commit stages no `*.test.ts`). Run `bunx simple-git-hooks` to reinstall them after changing the hook config in `package.json`.

## Run

```bash
arise daemon
arise repo add /path/to/project
arise quest "add a health endpoint" --repo /path/to/project
arise status
```

Dashboard: run `arise dashboard` and open the printed one-time login URL (loopback only; the port follows `ARISE_PORT`, default `7777`). The daemon logs a login URL at startup too. Links expire after two minutes and can be used once. The resulting HttpOnly, SameSite=Strict cookie authenticates API requests and SSE; sessions end on daemon restart. Request a fresh link with `arise dashboard`.

### API credentials and webhook ingress

On first boot the daemon generates a 256-bit API token in `$ARISE_HOME/state/api-token`, mode `0600`. Keep it private: it grants full daemon API access. `ARISE_API_TOKEN` overrides the file (use a strong random value for Docker or CI, for example `openssl rand -hex 32`). The CLI, MCP, Telegram and the default Node/Bun `@arise/client` transport read `ARISE_API_TOKEN` first, then the token file under `ARISE_HOME` (default `~/.arise`). Use the same environment/home as the daemon; a missing token reports how to configure it. Custom client fetch transports must supply credentials themselves. Browser clients use the session cookie, never the token file.

All `/api/*` methods and SSE require authentication except minimal `GET /api/health`. STOP state remains available at authenticated `/api/status`. Session-authenticated writes require an allowed browser Origin; bearer-authenticated CLI calls do not need Origin.

The main API/dashboard listener binds `127.0.0.1:ARISE_PORT`. Webhooks bind a separate `127.0.0.1:ARISE_WEBHOOK_PORT`, defaulting to `ARISE_PORT + 1` (`7778` by default). Only `/hooks/:id` and `/health` exist on webhook ingress; no API or dashboard routes are mounted there. Local webhook URLs use that port, and existing HMAC/token webhook verification is unchanged.

`ARISE_TUNNEL=none` is the default: cloudflared is not started. Explicitly set `ARISE_TUNNEL=quick` to expose **only the webhook listener** through cloudflared. Generated webhook URLs then use the tunnel URL. The main listener additionally rejects requests with Cloudflare headers. Neither API tokens nor dashboard login links belong in webhook URLs. No extra Docker host port is needed for a tunnel initiated inside the container.

## Where your data lives

Arise is a generic pipeline platform. The repo ships generic data in `defaults/` and the built-in integrations in `packages/builtins` (agents, the `code-quest` pipeline, a GitHub webhook). Everything you define lives outside the arise source tree, as YAML and scripts; you never write code that arise loads (see `docs/scripts.md`).

`~/.arise/` (mode 700; override with `ARISE_HOME`):

| Path           | Content                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------- |
| `config.yaml`  | global config: `configVersion: 1`, limits, workspace, notify, `llm.providers`, `modules.<id>` |
| `.env`         | secrets (mode 600), see `.env.example`; never returned in full by the API                     |
| `agents/`      | `<id>.yaml` agent definitions plus optional `<id>.md` system prompt                           |
| `skills/`      | `<id>/SKILL.md` folders, same layout OpenCode uses                                            |
| `tools/`       | `<id>.yaml` shell or script tools                                                             |
| `mcps/`        | `<id>.yaml` MCP servers (stdio or HTTP/SSE); env referenced by name only                      |
| `cron/`        | `<id>.yaml` cron jobs (`schedule` + `then: { uses, with }`)                                   |
| `webhooks/`    | `<id>.yaml` inbound webhook routes (`POST /hooks/<id>`)                                       |
| `channels/`    | `<id>.yaml` channel send scripts                                                              |
| `watchers/`    | `<id>.yaml` watchers (`params`, `emits`, `every`, `run`) that emit events                     |
| `triggers/`    | `<id>.yaml` event → then: rules (also implied from webhook/cron/watcher `then:`)              |
| `actions/`     | `<id>.yaml` file-declared actions (`run` + JSON Schema `with`/`outputs`)                      |
| `events/`      | `<id>.yaml` event payload JSON Schema plus `key`                                              |
| `guardrails/`  | `<id>.yaml` guardrail scripts (`on`, `run`, `appliesTo`)                                      |
| `scripts/`     | executables referenced by steps, cron jobs, webhooks and channels                             |
| `pipelines/`   | `<id>.yaml` pipeline DAGs                                                                     |
| `runtimes/`    | `<id>.yaml` ACP agent runtimes (`command`, `args`, `env`, `capabilities`)                     |
| `schemas/`     | JSON Schema copies written by `arise init` for yaml-language-server                           |
| `logs/`        | daemon and engine logs                                                                        |
| `denylist.txt` | names that must never appear in the arise repo (mode 600), see below                          |

`workspace.base` in `config.yaml` names the branch quest worktrees start from (default `main`). `workspace.keep: true` keeps the scratch directory `~/.arise/workspaces/<quest-id>/` of a quest that has no repository after it ends (default: removed). `limits.byLabel.<key>.<value>.maxConcurrent` and `.maxCostPerDayUsd` limit quests by label; quests with a repo are labelled `repo: <name>`. `auto` uses each repository's `origin/HEAD` branch, so one daemon can serve repositories whose default branch is `main`, `master` or `dev`. Quest commits use the git identity configured for the repository (`user.name` and `user.email`) and fall back to `arise <arise@localhost>` when none is set.

`llm.providers.<id>` configures the built-in `runtime: llm` adapter (OpenAI-compatible HTTP). `baseURL` is the API root; `apiKey` is the **name** of an environment variable in `~/.arise/.env`, never the secret itself. Example:

```yaml
llm:
  providers:
    openai:
      baseURL: https://api.openai.com/v1
      apiKey: OPENAI_API_KEY
```

An agent with `runtime: llm` and `model: openai/gpt-4o` uses that provider. A missing provider or empty env value fails the run with an error event.

The daemon also keeps its state here: `arise.db`, `opencode.db`, `worktrees/` (quests with a repo), `workspaces/` (quests without one) and the `STOP` file.

### Project overrides

Any registry folder above, plus `config.yaml`, can also live in `<project>/.arise/` of a managed repository. See `examples/arise/config.yaml` and `docs/config.md`. Every key has a default. `arise init` writes `configVersion: 1`, concept folders and editor schemas. `arise config validate [path]` checks a file or tree.

### Resolution order

Last wins, by id:

1. `defaults/` in the arise repo and the registry folders of the active built-in integrations (`builtin`)
2. `~/.arise/` (`user`)
3. `<project>/.arise/` (`project`)

Built-in entries can be disabled or overridden but not deleted. A user or project file that fails to parse or validate never stops the daemon: it is skipped or kept with its problems, which appear in the daemon log, the registry API and the dashboard, and built-in entries keep working. The dashboard and the API write only to `~/.arise/` or the project's `.arise/`, never into the arise source tree.

## Dashboard

The dashboard is a management console: Quests (Kanban), Pipelines, Cron, Webhooks, Channels, Agents, Skills, MCP, Tools, Integrations, Sessions, Analytics, Logs, Config, Keys and Settings. Every registry tab reads and writes the same files listed above, with validation and hot reload.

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

## Quality gate

`bun run check` runs lint, format, typecheck, the ratchet, knip, the SDK API snapshot, tests with coverage, diff coverage and the dashboard build.

- Ratchet: `scripts/quality-baseline.json` holds per-package violation counts and the phase at which each metric must reach 0; `scripts/phase.json` is the current phase. A count that goes up fails with `file:line`; a count that goes down prints a hint to run `bun run quality:update`, which rewrites the baselines (the check never lowers them itself). Metrics: git symbols, `as unknown as`, `.catch(() => undefined)`, file length, core and sdk files without a sibling test (`scripts/test-exempt.json` lists exemptions), the Biome rules in `biome.ratchet.json`, and `noPropertyAccessFromIndexSignature` (counted from a separate `tsc` run per project).
- Coverage: each package has a fixed floor (core 80, sdk 90, others 60). `cli` (44.2) and `dashboard` (57.4) keep P6 legacy exception floors in `scripts/coverage-baseline.json` (effective floor is that value minus 0.3 for measurement noise); those floors are not raised automatically. Diff coverage is unchanged: 90% of changed core and sdk lines and 70% elsewhere, measured against `git merge-base HEAD main`; it is skipped when there is no `main` ref.
- `bun run audit` (CI only) runs `bun audit` for high severity runtime advisories.

## Denylist

`~/.arise/denylist.txt` holds one case-insensitive pattern per line (`#` lines are comments): company names, internal hosts, user names. It stays on your machine.

- `bun run denylist` scans every tracked path and file for those patterns and rejects tracked `shadows/`, `local/`, `*.local.yaml` and `.arise/` files other than `.arise/config.yaml`.
- The pre-commit hook runs the same check on staged content (`bun scripts/denylist.ts --staged`).
- CI runs it with patterns from the `ARISE_DENYLIST` repository secret (comma or newline separated).

Findings print `file:line` and the pattern number, never the pattern itself. Without a denylist only the path rules apply.

## Planning with questions

The built-in code integration adds the `code.plan` step. Its `integrations.code.plan.mode` setting in `config.yaml`:

- `auto` (default): asks only when the task is ambiguous, then proposes a plan.
- `grill`: always asks at least one round of numbered questions, each with a recommended answer.
- `direct`: no questions and no plan approval.

Override per quest with `arise quest --grill "..."` or `--direct "..."` (this seeds the quest fact `plan.mode`). Answer with `arise answer <id> "..."` (`"yes all"` accepts every recommendation, shorthand such as `"1B; 2A; 3: my own text"` works too), review with `arise show <id>`, then `arise approve <id>` or `arise feedback <id> "..."`.

Quest control commands:

- `arise decide <id> <choice> [--note "..."]` submits a decision through `/api/quests/:id/decide`; for example `arise decide <id> answer --note "yes all"` or `arise decide <id> approve`.
- `arise message <id> <text>` sends guidance through `/api/quests/:id/message`, including resuming a blocked quest with guidance.
- `arise restart <id> [--from-start]` calls `/api/quests/:id/restart`: continue from the failed step, or rerun the entire pipeline with `--from-start`.

The convenience commands `approve`, `answer`, `feedback`, `steer`, `reject` and `retry` remain supported. They call the current routes: decisions for approve/answer, messages for feedback/steer, stop with reason `rejected by human` for reject, and restart for retry. `arise resume` still clears the global STOP; it is not quest guidance. The legacy quest HTTP aliases are deprecated and will be removed in a later change; `/stop` remains supported.

## Secrets

`GITHUB_TOKEN` falls back to `gh auth token`. Models run through the provider login stored in OpenCode (`opencode auth login`, or `arise login`). `ARISE_WEBHOOK_SECRET` is generated on first start if missing and stored in `~/.arise/state/webhook-secret` (mode 600); the daemon never writes `~/.arise/.env` and never changes its own process environment. Environment variables are read once at start by `boot/env.ts`; `~/.arise/.env` values fill what the environment does not set.

## Webhooks

Inbound webhooks are registry entries (`webhooks/<id>.yaml`) served at `POST /hooks/<id>`. The built-in GitHub integration ships the `github` webhook (secret `ARISE_WEBHOOK_SECRET`). The tunnel is disabled by default (`ARISE_TUNNEL=none`); waiting steps with a `poll` keep working without any tunnel. Set `ARISE_TUNNEL=quick` explicitly to start a cloudflared quick tunnel; the integration re-registers each repo's GitHub webhook whenever the URL changes. Only `/hooks/*` is meant for external traffic, but the quick tunnel exposes the entire unauthenticated API and dashboard: enable it only when you accept that exposure. See `examples/arise/webhooks/github.yaml` for starting a quest from a labelled issue, and `docs/scripts.md` for signatures (`github`, `gitlab`, `generic`), `transform` scripts, `deliver`, `deliverOnly`, `coalesce` and rate limits. Deliveries answer `202` and finish in the background.

## Cron

Cron jobs (`cron/<id>.yaml`) schedule triggers; a script job with `params`, `ttlMin` or `instances` is a watch template (see `docs/scripts.md`). `enabled` switches scheduled running; "Run now" (dashboard, `arise cron run <id>`) always works. A job without `schedule` runs only manually or from a webhook. Schedules are cron expressions, `every 2h`, `in 30m`, an ISO timestamp or natural forms like `daily at 09:00` and `weekdays at 09:00`. Actions are `pipeline`, `agent` (with a `model` pin and `skills`) and `script`; output goes to `deliver` targets (`local`, `telegram`, channel ids). An overlapping run is recorded as `skipped` (`concurrency: skip`); runs missed while the daemon was down are not replayed unless `catchUp: true`. History is kept per job (`arise cron history <id>`). See `examples/arise/cron/`.

## Models

`arise model` lists the models you can use. An agent's model is the `model` field of the agent (Agents page, `agents/<id>.yaml` or `agents:` in `config.yaml`) and applies from the next agent run.

## Integrations

GitHub, code planning and Telegram are built into arise. They are not extension points: enable, disable and configure them on the Integrations tab, with `arise integration list|enable|disable <id>`, or under `modules.<id>` in `config.yaml`. Unsupported configuration sections are rejected. An integration that fails validation, for example a missing token, is disabled with its problems listed and never stops the daemon; pipelines that use its steps are then rejected with a clear message.

To add your own behaviour write a script and wire it with YAML: pipeline steps, cron jobs, webhook transforms and channels all use one protocol. See `docs/scripts.md`, the samples in `examples/arise/scripts/` and the YAML in `examples/arise/`. `arise script test <path> --kind cron --input input.json [--arg x]... [--env KEY=VALUE]...` runs a script the way arise would.

Telegram: create a bot with @BotFather, set `ARISE_TELEGRAM_TOKEN` and `ARISE_TELEGRAM_CHAT_ID` in `~/.arise/.env`. The bot only reacts to that chat. It is a Channel plus an HTTP client of the daemon (`hc<AppType>()` and the `/api/events` stream): it has no direct access to the store. By default the daemon starts it against its own loopback API; to run it as a separate process set `integrations.telegram.enabled: false` and run `bun packages/server/src/boot/telegram-main.ts` (`ARISE_API_URL` or `ARISE_PORT` selects the daemon). `ARISE_LOCALE` (or `notify.locale`, default `en`) selects the language.

## MCP server

`packages/mcp` is a stdio MCP server and a thin client of the daemon API, so another agent can start quests, answer questions, approve and stop.

MCP exposes `arise_decide` (`id`, `choice`, optional `note`), `arise_message` (`id`, `text`) and `arise_restart` (`id`, optional `fromStart`). Existing convenience tools remain supported and use the same current routes as the CLI.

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

## Recovery and health

Step timeouts, automatic retries, quota pauses, resume after a daemon restart, wait deadlines, the watchdog and `arise doctor` are described in `docs/recovery.md`. Tune them with `limits.stepTimeoutMin`, `limits.stepIdleMin` and the `recovery` section of `config.yaml`. After upgrading the daemon, restart it: quests that were mid-step resume on their own from that step.

## Observability

- **Logs.** `~/.arise/logs/daemon.log` and stdout carry JSON lines. Everything logged while a job, step, agent run or script executes includes `quest_id`, `labels`, `step_id`, `attempt`, `run_id` and `job_id` where they apply, for example `jq 'select(.quest_id == "<id>")' ~/.arise/logs/daemon.log`.
- **Traces.** The daemon emits OpenTelemetry spans `job.run`, `step.run`, `agent.run` and `script.exec`, nested in that order. Nothing is exported by default. To export over OTLP/HTTP, set in `config.yaml` (user scope; restart the daemon after changing it):

  ```yaml
  observability:
    otlp:
      enabled: true
      endpoint: http://localhost:4318/v1/traces
      serviceName: arise
      headerEnv: { authorization: OTLP_AUTH }
  ```

  `endpoint` is the full traces URL; omit it to use the standard `OTEL_EXPORTER_OTLP_*` environment variables. `headerEnv` maps a header name to the name of a secret (`~/.arise/.env` or the environment), so tokens never sit in the config file.
- **Metrics.** `GET /api/metrics` (JSON) and `GET /api/metrics?format=prometheus` expose queue depth, job latency, retries by StepError, trigger dedupe and rate-limit counts, guardrail blocks and cost by agent, model and label. See `docs/api.md`.
- **Timeline.** The quest page shows a per-step timeline built from the step state transitions (`GET /api/quests/:id/timeline`).

## Emergency stop

`arise stop --all` (or `touch ~/.arise/STOP`) halts every pipeline at its next guard; `arise resume` clears it.

## Processes

Every process arise starts carries an `arise-` name, so `pgrep -fl arise-` lists them all.

- `arise-daemon`: the daemon. Run it with `bun --watch packages/server/src/boot/main.ts` to restart automatically on source changes.
- `arise-script:<file>`: a script run by a watcher, cron job, webhook, channel or pipeline step.
- `arise-tool:<command>`: a tool run from the registry.
- `arise-mcp:<command>`: an MCP connection test.
- `arise-tunnel`: the quick tunnel.

Agent sessions are not arise processes; they live in the OpenCode service.

## Packs

Install shareable workflows through the daemon with `arise pack add <source>`. See [Packs](packs.md) for trust review, sources, project scope, locks, config, fake-runtime tests and sample publication.
