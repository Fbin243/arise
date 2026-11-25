# HTTP API

The main listener is `http://127.0.0.1:7777` (`ARISE_PORT`). Paths below include `/api`. Send JSON bodies with `Content-Type: application/json`; errors normally contain `error`, optionally `problems`.

## Authentication

All API routes and streams require `Authorization: Bearer <token>` or a dashboard session cookie, except `GET /api/health`. The daemon uses `ARISE_API_TOKEN` or generates `$ARISE_HOME/state/api-token` with mode `0600`. CLI, MCP and the default Node/Bun client transport read that credential automatically.

`POST /api/dashboard/login` requires bearer authentication and returns `{ path }`, a single-use `/auth?token=...` link valid for two minutes. Opening it sets an HttpOnly, SameSite=Strict cookie and redirects to `/`. Sessions end on daemon restart, after 12 hours, or on `POST /api/dashboard/logout`, which clears the cookie. Browser-session writes (including logout) require an allowed Origin. `arise dashboard` prints a fresh link.

Every request, including `/api/health`, must carry a `Host` of `127.0.0.1`, `localhost` or `[::1]` (any port) or an entry of `ARISE_ALLOWED_HOSTS`; otherwise the response is `403 { "error": "host not allowed" }` regardless of credentials.

Webhook ingress is a separate listener; see below. Never expose the API listener through a public proxy.

## System and streams

- `GET /api/health`: minimal `{ ok: true }`, unauthenticated.
- `GET /api/status`: `{ ok: true, stop }`.
- `POST /api/stop`: set global STOP.
- `POST /api/resume`: clear global STOP.
- `POST /api/restart`: request daemon restart.
- `GET /api/events`: SSE `ready`, `change`, `activity`, `ping`. Change events carry CDC batches; activity events carry agent activity.
- `GET /api/health/doctor`: `{ status, at, checks }`; `?cached=1` prefers the latest report.
- `POST /api/health/doctor/scan`: run watchdog checks now.
- `GET /api/metrics`: `{ families }`; `?format=prometheus` returns Prometheus text. `arise_routes_total{route,tier,outcome}` counts request resolutions (`outcome` is `routed` or `rejected`).

## Repositories and quests

**Breaking:** `POST /api/quests` no longer exists. Use `POST /api/requests`; `prompt` is now `text` and `source` is required.

- `GET /api/repos`: registered repositories.
- `POST /api/repos`: `{ path }`; returns `{ id, name }`.
- `GET /api/quests`: quest summaries.
- `POST /api/requests`: the single ingress for new work. Body: `{ text, source, channel?, repo?, labels?, actor?, pipeline?, mode?, facts?, body?, headers?, query?, key? }`. `source` names the sender (`cli`, `mcp`, `http`, `telegram`); `repo` accepts an id, name or path; `labels` is a string map; `mode` is `interactive` or `autonomous` (default by source); `facts` seed the quest (for example `plan.mode`); `key` makes redelivery idempotent. The daemon resolves the pipeline inline (explicit `pipeline`, then channel shorthand, then `routes:`), then records `request.received`, creates the quest and records `quest.routed` in one transaction. Returns `201 { id, pipeline, route: { by, rule } }`; a repeated `key` returns `200` with the original quest. No matching route returns `422 { error, suggestions, problems }` where `suggestions` lists enabled pipelines. See [Routes](config.md#routes).
- `POST /api/routes/test`: dry run of `POST /api/requests`. Same body (`key` is ignored). It resolves the route and returns `200` without creating a quest, emitting an event or calling the LLM router: `{ ok: true, pipeline, route: { by, rule }, with, reason, router, problems }` when a pipeline is chosen, or `{ ok: false, rejected, suggestions, problems, action, deliver }` when the request would be rejected (`action` is `reject` or `reply`; nothing is delivered). `router` is `{ pipelines }`, the allowlist, when the chosen pipeline is the router, otherwise `null`. `problems` lists route script failures. Route and `filter` scripts do run. An invalid body returns `400`; an unknown `repo` fails like a real request.
- `GET /api/routes?repo=...`: `{ routes, channels, pipelines }`: the effective `routes:` entries in order, the channels that have a `pipeline`, and the enabled pipeline ids.
- `GET /api/quests/:id`: detail including facts, steps and timeline events, and `route`: `{ by, rule?, confidence? }` (the decision that started the quest; `by` is `explicit`, `channel`, `static`, `script` or `llm`) or `null` for quests without one.
- `GET /api/quests/:id/activity?limit=100`: recent activity; limit is 1–200.
- `GET /api/quests/:id/steps`: DAG and step progress.
- `GET /api/quests/:id/timeline`: `{ transitions }`.
- `GET /api/quests/:id/transcript`: `{ sessions }`; unavailable transcripts return `503`, upstream errors `502`.
- `GET /api/quests/:id/worktrees`: available worktrees.
- `POST /api/quests/:id/worktree`: `{ target, confirm? }`; returns the selected worktree and branch. Confirmation required returns `409` with `needsConfirm` and `reasons`; refusal returns `422`.

Quest controls:

- `POST /api/quests/:id/decide`: `{ choice, note? }`.
- `POST /api/quests/:id/message`: `{ text }`.
- `POST /api/quests/:id/stop`: `{ reason? }`.
- `POST /api/quests/:id/signal`: a signal object with `kind`: `decide` (`choice`, `note?`), `message` (`text`), `resume`, or `stop` (`reason?`).
- `POST /api/quests/:id/restart`: `{ fromStart? }`; default continues from the failed step.
- `POST /api/quests/:id/pause`: `{ reason? }`.
- `POST /api/quests/:id/unpause`: resume a manual pause.
- `POST /api/quests/:id/interrupt`: `{ reason? }`; abort current execution.
- `POST /api/quests/:id/steps/:step/retry`: retry one step.
- `POST /api/quests/:id/steps/:step/skip`: `{ reason? }`.
- `POST /api/quests/:id/steps/:step/goto`: `{ text? }`.
- `PUT /api/quests/:id/facts`: `{ facts, replace? }`; merges by default, `null` removes a key.

Control responses normally contain `{ ok: true }`. Preconditions and recovery behavior are described in [Recovery](recovery.md).

## Registry

The following operations exist for each of `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`, `channels`, `runtimes`, `triggers`:

- `GET /api/<kind>/:id?repo=...`: resolved entry, source files and problems.
- `PUT /api/<kind>/:id?scope=user|project&repo=...`: save `{ raw }` (YAML, or SKILL.md for skills), or `{ value }` with a structured entry object; agents also accept `system` alongside `raw`.
- `PATCH /api/<kind>/:id?scope=user|project&repo=...`: `{ enabled }`.
- `DELETE /api/<kind>/:id?scope=user|project&repo=...`: remove a writable override.

`GET /api/<kind>?repo=...` lists entries for `agents`, `skills`, `tools`, `mcps`, `pipelines`, `channels`, `runtimes`, `triggers`. Cron and webhook lists are operational views:

- `GET /api/cron`; `GET /api/webhooks`.
- `GET /api/registry/entries/cron?repo=...`; `GET /api/registry/entries/webhooks?repo=...`: registry views.

`POST /api/<kind>/:id/test?repo=...` accepts a JSON object for `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `channels`, `runtimes`, `triggers`. Tests can execute trusted scripts or probe external services. Webhook testing is separate below.

- `POST /api/pipelines/:id/run`: `{ repo, prompt, facts? }`; returns `{ id }`.
- `POST /api/registry/validate`: `{ path?, scope?, repo? }`; returns validation results and problems.
- `POST /api/registry/init`: `{ path?, scope?, repo? }`; create configuration and editor schemas.
- `GET /api/registry/schemas`: schema documents.
- `GET /api/registry/schemas/:concept`: one schema.

Reads may select project resolution with `repo`; writes default to user scope. Project writes require a managed repository. Bundled entries cannot be deleted. Use [Configuration](config.md) for document shapes; API resolved values can contain normalized numeric timing fields rather than YAML durations.

## Automation

- `POST /api/cron/:id/run`: run a non-template job even when disabled; returns `{ ok, runId, run }`. `run` can be null while still executing.
- `GET /api/cron/:id/runs?limit=50`: `{ key, runs }`.
- `GET /api/webhooks/:id/deliveries?limit=50`: `{ deliveries }`.
- `POST /api/webhooks/:id/validate?repo=...`: validate an entry without sending a delivery.
- `POST /api/webhooks/:id/test`: `{ payload?, headers? }`; bypasses signature verification, waits for processing and returns `{ ok, status, body, outcome, events, actions }`.
- `POST /api/scripts/test`: `{ run, kind, repo?, args?, env?, timeoutSec?, input? }`; returns `{ ok, result }`. Kinds: `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`.
- `GET /api/channel-results`: in-memory latest delivery results keyed by channel id.

Core events that triggers can subscribe to with `when`:

- `quest.completed`: `{ quest, pipeline, labels }`; `match` can use `pipeline` or `labels.<key>`.
- `quest.blocked`: `{ quest, reason }`.
- `quest.restarted`: `{ quest }`.

Watchers and instances:

- `GET /api/watchers`: `{ items }` with available templates.
- `GET /api/watches`: `{ items }`; filters `status=active|stopped|expired|failed`, `quest`, `watcher`.
- `POST /api/watches`: `{ watcher, params?, origin?, ttlMin?, quest?, session?, every?, deliver? }`; returns `{ ok, created, watch }`.
- `GET /api/watches/:id`: instance detail.
- `DELETE /api/watches/:id`: stop an instance.
- `POST /api/watches/:id/run`: run now; `409` if already running.
- `POST /api/watches/:id/resume`: `{ ttlMin? }`, default 120.
- `POST /api/watches/:id/reset`: clear script state.
- `GET /api/watches/:id/runs?limit=50`: history (limit 1–500).

## Integrations and accounts

- `GET /api/integrations`: built-in integration state, contributions, schemas and problems.
- `GET /api/integrations/:id`: one integration.
- `PATCH /api/integrations/:id`: `{ enabled }`.
- `PUT /api/integrations/:id/config`: `{ value }` (configuration object).
- `GET /api/models`: `{ available }`.
- `GET /api/providers`: provider authentication state.
- `POST /api/providers/:id/key`: `{ key }`.
- `POST /api/providers/:id/oauth`: `{ methodId }`; starts an authentication attempt.
- `GET /api/providers/:id/oauth/:attempt`: attempt status.
- `POST /api/providers/:id/oauth/:attempt/complete`: `{ code? }`.

## Settings and observability

- `GET /api/config/schema`: global settings JSON Schema.
- `GET /api/config?scope=user|project&repo=...`: configuration view.
- `PUT /api/config?scope=user|project&repo=...`: `{ value }`.
- `GET /api/keys`: key metadata, not full secret values.
- `PUT /api/keys/:name`: `{ value }`.
- `DELETE /api/keys/:name`: remove a key.
- `GET /api/logs?tail=200&level=info`: `{ path, entries }`; tail is clamped to 1–5000.
- `GET /api/logs/stream?level=info`: SSE `ready`, `log`, `ping`.
- `GET /api/analytics`: filters `from`, `to`, `groupBy`, `repo`.
- `GET /api/sessions`: filters `q`, `questId`, `repo`, `limit`.

## Packs

- `GET /api/packs?repo=...`; `GET /api/packs/:owner/:name?repo=...`.
- `GET /api/packs/outdated?scope=user|project&repo=...`.
- `GET /api/packs/verify?scope=user|project&repo=...`.
- `GET /api/packs/search?q=...&index=...&github=false`.
- `POST /api/packs/inspect`: `{ source, scope?, repo? }`.
- `POST /api/packs/update`: `{ id, scope?, repo? }`.
- `POST /api/packs/restore`: `{ scope?, repo? }`.
- `POST /api/packs/install`: `{ token, confirm }`; confirmation must match the inspection token.
- `POST /api/packs/cancel`: `{ token }`.
- `PUT /api/packs/:owner/:name/settings?scope=user|project&repo=...`: `{ enabled?, config? }`.
- `DELETE /api/packs/:owner/:name?scope=user|project&repo=...&force=true`.
- `POST /api/packs/validate`, `POST /api/packs/test`, `POST /api/packs/publish`: `{ path, tag?, dryRun? }`.

Inspect/update/restore prepare a trust review before installation. See [Packs](packs.md).

## Webhook ingress

Only `GET /health` and `POST /hooks/:id` are mounted on `127.0.0.1:ARISE_WEBHOOK_PORT` (default `7778`). This listener has no daemon API or dashboard. It applies the same `Host` allowlist (`403 { "error": "host not allowed" }`), extended with the quick tunnel hostname once the tunnel is up. Authentication is the entry's `verify` configuration, not the API bearer token.

Admission returns `404` for unknown/disabled entries, `401` for verification failure, `400` for invalid JSON without a script parser, `429` for rate limits, or `200` for ignored/duplicate deliveries. Accepted asynchronous work returns `202` (`accepted` or `coalesced`). Inspect delivery history for the final outcome.

The public event payload is `{ body, headers, query?, repo }`; headers are lowercase. `match` uses relative payload paths such as `body.action`; templates use `event.body.action`. Raw delivery bookkeeping is internal, not a public payload contract.
