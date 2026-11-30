# HTTP API

Use this reference to build a daemon client. The main listener is `http://127.0.0.1:7777` (`ARISE_PORT`). Paths below include `/api`. Send JSON bodies with `Content-Type: application/json`; errors normally contain `error`, optionally `problems`. See [Setup](setup.md#credentials-and-listeners) for listener and credential configuration.

## Authentication

All API routes and streams require `Authorization: Bearer <token>` or a dashboard session cookie, except minimal `GET /api/health`. The daemon uses `ARISE_API_TOKEN` or generates `$ARISE_HOME/state/api-token` with mode `0600`. This credential grants full API authority. CLI, MCP and the default Node/Bun client transport read it automatically; custom transports must supply authentication.

`POST /api/dashboard/login` requires bearer authentication and returns `{ path }`, a single-use `/auth?token=...` link valid for two minutes. Opening it sets an HttpOnly, SameSite=Strict cookie and redirects to `/`. Sessions end on daemon restart, after 12 hours, or on `POST /api/dashboard/logout`, which clears the cookie. Browser-session writes (including logout) require an allowed Origin. `arise dashboard` prints a fresh link.

Every request, including `/api/health`, must carry an allowed `Host`: `127.0.0.1`, `localhost` or `[::1]` (any port), or an entry of the daemon process's `ARISE_ALLOWED_HOSTS`. Otherwise the response is `403 { "error": "host not allowed" }` regardless of credentials. On authenticated API routes, a supplied foreign Origin is rejected even with bearer authentication. The main listener also rejects Cloudflare forwarding headers.

Webhook ingress is a [separate listener](#webhook-ingress). Never expose the API listener through a public proxy. Do not put the API token in query parameters, webhook URLs, logs or shared examples.

### Make an authenticated read

With a running daemon, Python 3 and the same home/environment as that daemon, this reads status without printing the token or placing it in command arguments:

```bash
python3 - <<'PY'
import json
import os
from pathlib import Path
import urllib.request

home = Path(os.environ.get("ARISE_HOME", str(Path.home() / ".arise")))
token = os.environ.get("ARISE_API_TOKEN") or (home / "state" / "api-token").read_text().strip()
base = os.environ.get("ARISE_API_URL") or "http://127.0.0.1:" + os.environ.get("ARISE_PORT", "7777")
request = urllib.request.Request(base + "/api/status", headers={"Authorization": "Bearer " + token})
with urllib.request.urlopen(request, timeout=10) as response:
    print(json.dumps(json.load(response)))
PY
```

Expect `{"ok": true, "stop": false}` when global STOP is clear. A minimal health response only proves liveness; it does not prove authentication, registry validity or runtime readiness.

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

Both `/api/events` and `/api/logs/stream` require authentication, send a `ready` event and heartbeat `ping` events every 15 seconds. Use a bearer-capable SSE client or a dashboard session cookie; there is no query-token authentication.

## Repositories and quests

Create work with `POST /api/requests`, not `POST /api/quests`. The current ingress uses `text` and required `source`; see [Changelog](../CHANGELOG.md) for migration history.

- `GET /api/repos`: registered repositories.
- `POST /api/repos`: `{ path }`; returns `{ id, name }`.
- `GET /api/quests`: quest summaries.
- `POST /api/requests`: submit new work; [request contract](#request-body-and-routing) below.
- `POST /api/routes/test`: preview routing using the same body, ignoring `key`; [preview responses](#route-preview) below.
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

Control responses normally contain `{ ok: true }`. Facts responses also contain `changed`; interrupt responses contain `interrupted`. Preconditions and recovery behavior are described in [Recovery](recovery.md).

### Request body and routing

`POST /api/requests` accepts:

```json
{ "text": "Prepare a report", "source": "http", "pipeline": "daily-report", "facts": { "report.date": "2026-11-25" } }
```

This is a body-shape example; `daily-report` must name an installed, enabled pipeline before you submit it.

- Required `text` and nonempty `source`. Source names the sender, such as `cli`, `mcp`, `http` or `telegram`; it is not a closed enum.
- Optional `channel`, `repo` (managed id, name or path), `actor`, `pipeline`.
- Optional `labels`, `headers`, `query`: string maps; `facts`: object seeding quest facts; `body`: arbitrary JSON for routing.
- Optional `mode`: `interactive` or `autonomous`. Omitted mode is autonomous for source prefixes `webhook:`, `cron:`, `watch:`, and interactive otherwise. Explicit mode overrides that default.
- Optional `key`: redelivery key. Reusing an accepted key returns the original quest; reusing a rejected key returns its rejection.

Resolution is explicit pipeline → channel shorthand (deprecated) → first matching route. The daemon records `request.received`, creates the quest and records `quest.routed` in one transaction after resolution.

Accepted work returns `201 { id, pipeline, route: { by, rule } }`; accepted-key replay returns `200` with the same shape. No matching route returns `422 { error, suggestions, problems }`, with enabled pipelines in suggestions. Invalid bodies return `400`; an unknown managed repo fails rather than registering a path implicitly. See [Routes](config.md#routes) for selection and enrichment.

### Route preview

`POST /api/routes/test` returns `200` for either selection or rejection:

- Selected: `{ ok: true, pipeline, route: { by, rule }, with, reason, router, problems }`.
- Rejected: `{ ok: false, rejected, suggestions, problems, action, deliver }`. Action is `reject` or `reply`; preview delivers nothing.

`router` is `{ pipelines }` when the selected route offers an allowlist to the router, otherwise `null`. Problems lists route/filter failures.

Preview creates no quest or routing events, increments no route-resolution metrics and does not call the LLM router. **Route/filter scripts still execute and can have side effects.** Invalid bodies return `400`; unknown repos fail as for real requests.

## Registry

The following operations exist for each of `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`, `channels`, `triggers`:

- `GET /api/<kind>/:id?repo=...`: resolved `value`, authoring `doc`, source `files`, origin, problems and warnings.
- `PUT /api/<kind>/:id?scope=user|project&repo=...`: save `{ raw }` (YAML, or SKILL.md for skills), or `{ value }` with a structured entry object; agents also accept `system` alongside `raw`.
- `PATCH /api/<kind>/:id?scope=user|project&repo=...`: `{ enabled }`.
- `DELETE /api/<kind>/:id?scope=user|project&repo=...`: remove a writable override.

`GET /api/<kind>?repo=...` lists entries for `agents`, `skills`, `tools`, `mcps`, `pipelines`, `channels`, `triggers`. Cron and webhook lists are operational views:

- `GET /api/cron`; `GET /api/webhooks`.
- `GET /api/registry/entries/cron?repo=...`; `GET /api/registry/entries/webhooks?repo=...`: registry views.

`POST /api/<kind>/:id/test?repo=...` accepts a JSON object for `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `channels`, `triggers`. Tests can execute trusted scripts or probe external services. Webhook testing is separate below.

- `POST /api/pipelines/:id/run`: `{ repo, prompt, facts? }`; returns `{ id }`.
- `POST /api/registry/validate`: `{ path?, scope?, repo? }`; returns validation results and problems.
- `POST /api/registry/init`: `{ path?, scope?, repo?, model? }`; create configuration folders and editor schemas. Model is written only when creating a new config; existing config is preserved.
- `GET /api/registry/schemas`: schema documents.
- `GET /api/registry/schemas/:concept`: one schema.

Reads may select project resolution with `repo`; writes default to user scope. Project writes require a managed repository. Writes inside the arise source tree are refused. Bundled entries cannot be deleted; disable or override them instead. Installed pack entries cannot be toggled or deleted through individual registry routes: configure/remove the pack, or create your own short-id override.

These CRUD routes do not extend to every schema concept. Watchers have the operational endpoints below; actions and event schemas remain file-defined; guardrails have their own endpoints below. Use [Configuration](config.md) for document shapes. Resolved `value` may contain normalized numeric timing fields; it is not interchangeable with authoring `doc` or raw YAML.

## Guardrails

Guardrails are not registry kinds. Ids are plain (`id`) for project and user files, or `<owner>/<name>:<id>` for pack files (URL-encode them).

- `GET /api/guardrails?repo=...`: `{ items, problems }`. Each item has `id`, `origin` (`project`, `user` or a pack origin), `path`, `shadowedBy` (`project`, `user` or null when a higher tier overrides it), `enabled`, `on`, `run`, `description` and `problems`. Lookup order is project, user, then packs. An ambiguous pack id is reported in `problems`.
- `GET /api/guardrails/:id?repo=...`: the effective item plus `raw` file text; 404 if unknown.
- `PUT /api/guardrails/:id?scope=user|project&repo=...`: body `{ raw }` or `{ value }`, validated against the guardrail schema (422 with `problems`). Pack ids return 409; writes inside the arise source tree are refused. Returns `shadows`, the pack guardrails this file overrides.
- `PATCH /api/guardrails/:id?scope=...`: `{ enabled }`. `DELETE /api/guardrails/:id?scope=...` removes the scope's file (404 if none).
- `POST /api/guardrails/:id/test?repo=...`: `{ point?, input?, labels? }`; runs the trusted script with the runtime stdin shape and returns `{ ok, applies, point, decision?, problems }`. `applies` is false when `point` is not in `on` or `appliesTo.labels` do not match.

## Automation

- `POST /api/cron/:id/run`: run a non-template job even when disabled; returns `{ ok, runId, run }`. `run` can be null while still executing.
- `GET /api/cron/:id/runs?limit=50`: `{ key, runs }`.
- `GET /api/webhooks/:id/deliveries?limit=50`: `{ deliveries }`.
- `POST /api/webhooks/:id/validate?repo=...`: validate an entry without sending a delivery.
- `POST /api/webhooks/:id/test`: `{ payload?, headers? }`; bypasses signature verification, admission rate limits and delivery-id dedupe, waits for processing and returns `{ ok, status, body, outcome, events, actions }`. It does not verify production ingress authentication.
- `POST /api/scripts/test`: `{ run, kind, repo?, args?, env?, timeoutSec?, input? }`; returns `{ ok, result }`. Kinds: `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`. Result is parsed `silent`, `text`, `json` or `failed`, not a full surface-specific execution; see [script testing](scripts.md#try-a-file-script).
- `GET /api/compiled-triggers`: every trigger the engine holds as `{ items, waits }`. `GET /api/triggers` lists only files in `triggers/`; this endpoint adds the triggers compiled from cron jobs, webhooks and watchers. Each item has `id`, `source`, `origin` (`managed`, `cron`, `webhook`, `watcher` or `other`), `owner` (the cron, webhook or watcher id, else null), `when`, `ifExpr`, `filterScript`, `dedupeKey`, `debounceMs`, `maxWaitMs`, `rateLimit`, `concurrency` and `action` (the compiled `then`). Temporary triggers of `wait` steps are not listed; `waits` counts them. The list covers all repositories and is read only: compiled triggers cannot be edited through `/api/triggers/:id`.
- `GET /api/channel-targets`: `{ items }` of the built-in, extra and integration channels that can receive deliveries, as `{ id, kind, owner, running, receives, broadcast }`. `kind` is `local`, `extra` or `integration`; `owner` is the integration id; `running` is false for an integration whose service is not started. Channels defined in `channels/` are listed by `GET /api/channels`.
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

Instances require a positive TTL and cadence of at least five seconds; defaults are the template's values, or one minute and 120 minutes. Bind to a quest or a session, not both. Unknown or missing required parameters are rejected. See [Watchers](scripts.md#watchers) for named parameters and delivery behavior.

## Integrations and accounts

- `GET /api/integrations`: built-in integration state, contributions, configuration and problems; does not return schemas. Each item also carries `pack` (the bundled pack `{ id, enabled, status }`, or `null`), `enabledBy` (`module`, or `pack` when a deprecated `packs.<id>.enabled` decides), `conflicts` (strings describing a `packs.<id>.enabled` override or its deprecation) and `dependents` (ids of installed packs that list the integration under `requires.integrations`).
- `GET /api/integrations/:id`: one integration.
- `PATCH /api/integrations/:id`: `{ enabled }`; also removes a stale `enabled` from the bundled pack entry under `packs` in the same file. Response: `{ ok, reloadProblems, integration }`.
- `PUT /api/integrations/:id/config`: `{ value }` (configuration object).
- `GET /api/models`: `{ available }`.
- `GET /api/providers`: provider authentication state.
- `POST /api/providers/:id/key`: `{ key }`.
- `POST /api/providers/:id/oauth`: `{ methodId }`; starts an authentication attempt.
- `GET /api/providers/:id/oauth/:attempt`: attempt status.
- `POST /api/providers/:id/oauth/:attempt/complete`: `{ code? }`.
- `GET /api/provider-profiles`: every saved account with its provider, label, active flag and usage.
- `POST /api/providers/:id/profiles/:profile/activate`, `PATCH /api/providers/:id/profiles/:profile` (`{ label }`), `DELETE /api/providers/:id/profiles/:profile`: manage one account of provider `:id`.
- `GET /api/provider-profiles/settings`: `{ autoSwitch }`; off by default and stored in `state/profile-settings.json`.
- `PUT /api/provider-profiles/settings`: `{ autoSwitch }`. When on, a run that hits a usage limit switches to another usable account of the same provider and continues the same session once; when off, the run fails without switching. Accounts of other providers are never used.

## Settings and observability

- `GET /api/config/schema`: global settings JSON Schema.
- `GET /api/config?scope=user|project&repo=...`: `{ scope, repo, path, exists, value, effective }`; raw file settings and effective merged/defaulted settings.
- `PUT /api/config?scope=user|project&repo=...`: `{ value }`; replaces general settings in the selected file, preserving existing `packs`. Use pack settings endpoints to change packs, not this body.
- `GET /api/keys`: key metadata, not full secret values.
- `PUT /api/keys/:name`: `{ value }`.
- `DELETE /api/keys/:name`: remove a key.
- `GET /api/logs?tail=200&level=info`: `{ path, entries }`; default tail 200, clamped to 1–5000. `level=info` is an example filter; omitted level defaults to `trace`. Without a logger, returns `{ path: null, entries: [] }`.
- `GET /api/logs/stream?level=info`: authenticated SSE `ready`, `log`, `ping`; same level default/filter.
- `GET /api/analytics`: filters `from`, `to`, `groupBy`, `repo`.
- `GET /api/sessions`: filters `q`, `questId`, `repo`, `limit`.

## Packs

- `GET /api/packs?repo=...`; `GET /api/packs/:owner/:name?repo=...`: pack state, source, commit/hash, permissions, dependencies, config and `configSchema`.
- `GET /api/packs/outdated?scope=user|project&repo=...`.
- `GET /api/packs/verify?scope=user|project&repo=...`: `{ results }` with `{ id, version, ok, problems, integrations: [{ id, state: ok|disabled|missing }] }`; a required integration that is disabled or missing makes the result not ok.
- `GET /api/packs/search?q=...&index=...&github=false`.
- `POST /api/packs/inspect`: `{ source, scope?, repo? }`.
- `POST /api/packs/update`: `{ id, scope?, repo? }`.
- `POST /api/packs/restore`: `{ scope?, repo? }`.
- `POST /api/packs/install`: `{ token, confirm }`; confirmation must match the inspection token.
- `POST /api/packs/cancel`: `{ token }`.
- `PUT /api/packs/:owner/:name/settings?scope=user|project&repo=...`: `{ enabled?, config? }`. For a bundled pack, `enabled` is owned by its integration and returns `409` pointing at `PATCH /api/integrations/:id`; `config` is accepted. Pack views include `warnings` (for example a required integration that is not active).
- `DELETE /api/packs/:owner/:name?scope=user|project&repo=...&force=true`.
- `POST /api/packs/validate`, `POST /api/packs/test`, `POST /api/packs/publish`: `{ path, tag?, dryRun? }`.

Inspect/update/restore prepare a trust review before installation. Install confirmation must match the token for the reviewed content; pending reviews expire after 30 minutes. These operations can download sources, and tests run trusted scripts. See [Packs](packs.md).

## Webhook ingress

Only `GET /health` and `POST /hooks/:id` are mounted on `127.0.0.1:ARISE_WEBHOOK_PORT`. The webhook port defaults to the main API port plus one (`7778` with the default API port). This listener has no daemon API or dashboard. It applies the same `Host` allowlist (`403 { "error": "host not allowed" }`), extended with the quick tunnel hostname once the tunnel is up.

Authentication is the entry's `verify` configuration, not the API bearer token. Omitting verify leaves ingress unauthenticated. Configure it before exposing a hook.

Admission returns `404` for unknown/disabled entries, `401` for verification failure, `400` for invalid JSON without a script parser, `429` for rate limits, or `200` for ignored/duplicate deliveries. Accepted asynchronous work returns `202` (`accepted` or `coalesced`). Inspect delivery history for the final outcome.

The public event payload is `{ body, headers, query?, repo }`; headers are lowercase. `match` uses relative payload paths such as `body.action`; templates use `event.body.action`. Raw delivery bookkeeping is internal, not a public payload contract.
