# Arise daemon HTTP API

Base URL: `http://127.0.0.1:<ARISE_PORT>` (default port `7777`). Every route below lives under `/api` unless noted. The daemon only listens on loopback.

## Conventions

- Request and response bodies are JSON (`content-type: application/json`), except SSE streams (`text/event-stream`).
- Requests from a browser must carry an allowed `Origin` (the daemon's own origin and the Vite dev server); others get `403 {"error":"origin not allowed"}`. Requests without `Origin` (curl, CLI, MCP) are allowed.
- Errors: `{ "error": string, "problems"?: string[] }` with status `400` (bad input), `403` (write guard), `404` (unknown id), `409` (conflict, for example deleting a builtin), `422` (validation failed; `problems` lists every reason), `500` (anything else), `502`/`503` (an upstream is unavailable).
- Timestamps are epoch milliseconds.
- `repo` query/body values accept a repo id, name or absolute path.

### Scope selection

Writes to registries and config take `?scope=user|project&repo=<repo>`:

| scope            | written under              | needs `repo` |
| ---------------- | -------------------------- | ------------ |
| `user` (default) | `~/.arise/` (`ARISE_HOME`) | no           |
| `project`        | `<repoPath>/.arise/`       | yes          |

Reads take `?repo=<repo>` to resolve with that repo's project layer (`defaults/` → `~/.arise/` → `<repo>/.arise/`). Without `repo` the view is `defaults/` → `~/.arise/`.

Write guard: any target path inside the arise source tree is refused with `403`. Builtin entries (from the repo's `defaults/`) cannot be deleted (`409`); disable them with `PATCH` instead, which writes an override file in the chosen scope.

## Health and repos

### `GET /api/health`

`{ "ok": true, "stop": boolean }` — `stop` is true while the STOP file exists.

### `POST /api/stop` / `POST /api/resume`

Write or remove the STOP file. Response `{ "ok": true }`.

### `GET /api/repos`

`[{ "id": string, "path": string, "name": string }]`

### `POST /api/repos`

Body `{ "path": string }`. Registers a local git checkout. Response `{ "id": string, "name": string }`.

## Quests

### `GET /api/quests`

Array of `QuestView`:

```json
{
  "id": "uuid",
  "repoId": "uuid",
  "title": "first line of prompt",
  "branch": "arise/1234abcd",
  "worktree": "/path/or/null",
  "slug": "string|null",
  "stage": "step stage or id currently active",
  "activity": "active|idle|waiting_input",
  "status": "cleared|terminated|needs_input|awaiting_approval|waiting|working|idle|<extension status hint>",
  "lane": "needs_you|working|waiting|ready|cleared",
  "needsHumanReason": "string|null",
  "facts": { "plan.state": "approval", "pr.number": 1 },
  "plan": {
    "state": "asking|answered|approval|revising|approved",
    "text": "string|null",
    "pendingQuestions": "string|null",
    "questions": [{ "number": 1, "text": "...", "options": [{ "key": "A", "label": "..." }], "recommended": "A|null" }],
    "questionRounds": 0,
    "revisionRounds": 0
  },
  "fixLoops": 0,
  "costUsd": 0.12,
  "createdAt": 0,
  "startedAt": 0,
  "updatedAt": 0
}
```

`status` and `lane` are derived at read time from generic facts (blocked, approval wait, waiting steps, completion) and an optional status hint an extension stores in the quest facts (`hint: { status, lane }`). `facts` is the per-quest key/value store extensions write to (for example `pr.number`, `pr.url` from the github extension); `plan` is a view of the `plan.*` facts written by the code extension and is `null` for other pipelines.

### `POST /api/quests`

Body `{ "repo": string, "prompt": string, "pipeline"?: string, "facts"?: object }`. `facts` seeds the quest facts (the code extension reads `plan.mode`: `grill|direct|auto`). `pipeline` defaults to the repo config's `pipeline`, else the default pipeline of an enabled extension (`code-quest` with the bundled code extension); unknown, disabled or invalid pipelines fail with `500`. Response `{ "id": string }`.

### `GET /api/quests/:id`

`QuestView` plus:

```json
{
  "prompt": "full prompt",
  "sessionId": "string|null",
  "pipeline": "code-quest",
  "events": [{ "id": "", "kind": "queued|agent:implementer|ci|...", "detail": "", "ts": 0 }],
  "costs": [{ "agent": "implementer", "usd": 0.4, "tokens": 1200, "runs": 2 }],
  "steps": [QuestStep]
}
```

### `GET /api/quests/:id/steps`

Array of `QuestStep`, in pipeline order, followed by rows for steps no longer in the definition:

```json
{
  "id": "ci",
  "kind": "wait",
  "stage": "ci_wait",
  "bot": "string|null",
  "needs": ["pr"],
  "status": "pending|running|success|fail|changes|wait|halted",
  "attempts": 1,
  "detail": "string|null",
  "updatedAt": 0
}
```

`kind` is `null` for orphan rows.

### Quest actions

All return `{ "ok": true }` unless noted.

| Route                           | Body                 | Effect                               |
| ------------------------------- | -------------------- | ------------------------------------ |
| `POST /api/quests/:id/approve`  | none                 | approve plan, approval gate or merge |
| `POST /api/quests/:id/reject`   | none                 | stop as rejected                     |
| `POST /api/quests/:id/answer`   | `{ "text": string }` | answer planning questions            |
| `POST /api/quests/:id/feedback` | `{ "text": string }` | ask for a plan revision              |
| `POST /api/quests/:id/resume`   | `{ "text": string }` | resume a blocked quest with guidance |
| `POST /api/quests/:id/steer`    | `{ "text": string }` | nudge the resume step's bot          |
| `POST /api/quests/:id/stop`     | none                 | terminate                            |
| `POST /api/quests/:id/retry`    | none                 | re-run from the start                |

### `GET /api/quests/:id/activity`

Last 100 live activity lines: `[{ "questId", "agent", "kind": "tool|text|reasoning|result|step|error", "text", "ts" }]`.

### `GET /api/quests/:id/transcript`

`{ "sessions": [TranscriptSession] }` where

```json
{
  "sessionId": "",
  "agent": "",
  "title": "",
  "created": 0,
  "cost": 0,
  "entries": [
    { "kind": "prompt|text|reasoning", "ts": 0, "text": "", "truncated": false },
    {
      "kind": "tool",
      "ts": 0,
      "name": "",
      "summary": "",
      "input": "",
      "output": "",
      "status": "completed|error|running",
      "truncated": false
    },
    { "kind": "error", "ts": 0, "text": "" }
  ]
}
```

Errors: `404` unknown quest, `503` transcript unavailable, `502` upstream failure.

### Worktrees

- `GET /api/quests/:id/worktrees` → `[{ "dir", "branch": "string|null", "head", "current": boolean, "usedBy": "questId|null" }]`
- `POST /api/quests/:id/worktree` body `{ "target": string, "confirm"?: boolean }` → `200 { "ok": true, "worktree", "branch" }`, `409 { "needsConfirm": true, "reasons": string[] }`, `422 { "error" }`.

### `GET /api/events` (SSE)

Events: `ready` (`{}`), `change` (`[{ "seq", "entity": "quests|costs|quest_events|quest_steps|quest_facts|events|cron_runs|webhook_deliveries", "entity_id", "op": "insert|update", "ts" }]`), `activity` (one activity line), `ping` every 15 s.

## Registries

Kinds: `bots`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`. Registry folders also exist inside extensions (`extensions/<id>/bots`, `pipelines`, ...) and load as `builtin`; `GET /api/cron` and `GET /api/webhooks` are the richer list views described below. Every kind supports the same routes.

### Entry shape (`EntryView`)

```json
{
  "id": "reviewer",
  "source": "builtin|user|project",
  "enabled": true,
  "path": "/abs/path/of/winning/file",
  "value": { "...": "resolved definition, see value shapes" },
  "problems": ["validation problems that mention this entry"]
}
```

`source` and `path` come from the last layer that defines the entry. Layers are merged key by key, so a user file holding only `model:` overrides the builtin model and keeps the rest.

### `GET /api/<kind>?repo=`

`{ "items": [EntryView], "problems": [string] }` — `items` sorted by id; `problems` is every problem in the resolved registries, including files that failed to parse (those are not in `items`).

### `GET /api/<kind>/:id?repo=`

`EntryView` plus `"files": { "<absPath>": "<file text>" }` — the winning yaml (and `.md` system prompt for bots, `SKILL.md` for skills) for editors. `404` if unknown.

### `PUT /api/<kind>/:id?scope=&repo=`

Create or replace the entry file in the selected scope. Body, one of:

- `{ "value": { ...definition } }` — JSON object of the definition (`id` is taken from the URL).
- `{ "raw": "yaml text" }` — YAML mapping for bots, tools, mcps, pipelines, cron, webhooks; `SKILL.md` text with optional `---` frontmatter for skills. Bots may add `"system": "prompt text"`.

Files written:

| kind   | files                                                                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| bots   | `bots/<id>.yaml` (without `system`) and `bots/<id>.md` when `system` is given; an existing `.md` in that scope is removed when `system` is absent |
| skills | `skills/<id>/SKILL.md` (frontmatter = every field except `body`)                                                                                  |
| others | `<kind>/<id>.yaml`                                                                                                                                |

Validation: Zod schema first (`422` with `problems` like `"access Invalid enum value..."`), then the whole registry is re-resolved for the scope (all registered repos for `user`); if the save introduces any new problem the previous files are restored and `422` is returned with the new problems. On success every repo runtime hot-reloads.

Response:

```json
{ "ok": true, "id": "helper", "scope": "user", "paths": ["/abs/written/file"], "reloadProblems": ["repo: reason a repo failed to reload"], "entry": EntryView }
```

### `PATCH /api/<kind>/:id?scope=&repo=`

Body `{ "enabled": boolean }`. Writes the resolved definition with the new flag into the selected scope (works for builtin entries). Same response and validation as `PUT`.

### `DELETE /api/<kind>/:id?scope=&repo=`

Deletes the entry's files in the selected scope. `409` if the entry is builtin and the scope has no file, `404` if neither. Response `{ "ok": true, "deleted": ["/abs/path"], "reloadProblems": [] }`.

### `POST /api/<kind>/:id/test?repo=`

Body depends on kind; every response includes `problems` (entry problems).

| kind      | body                                                                                                      | response                                                                                                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bots      | `{ "prompt"?: string, "skills"?: string[], "tools"?: string[], "mcps"?: string[] }` (extra step bindings) | `{ "ok": true, "bot", "model", "access", "skills": string[], "tools": string[], "mcps": string[], "system": string, "rendered": string }` or `{ "ok": false, ..., "error" }` |
| skills    | none                                                                                                      | `{ "ok": boolean (body non-empty), "id", "name", "description", "bodyChars": number }`                                                                                       |
| tools     | `{ "args"?: { [name]: string }, "timeoutMs"?: number (max 60000, default 15000) }`                        | `{ "ok", "exitCode": number                                                                                                                                                  | null, "timedOut", "durationMs", "stdout", "stderr", "argv": string[] }`; runs in a fresh temp dir with only `PATH`, `HOME` and the tool's env refs |
| mcps      | `{ "timeoutMs"?: number (default 10000) }`                                                                | `{ "ok": true, "tools": [{ "name", "description" }] }` or `{ "ok": false, "tools": [], "error" }`                                                                            |
| pipelines | none                                                                                                      | `{ "ok", "problems", "nodes": [{ "id", "kind", "stage", "bot": string                                                                                                        | null, "waits": string[] }], "edges": [{ "from", "to", "kind": "needs                                                                               | fail | changes" }] }` |
| cron      | none                                                                                                      | `{ "ok", "problems", "nextRuns": number[] }`                                                                                                                                 |
| webhooks  | none                                                                                                      | `{ "ok", "problems" }`                                                                                                                                                       |

### `POST /api/pipelines/:id/run`

Body `{ "repo": string, "prompt": string, "facts"?: object }`. Response `{ "id": questId }`.

### Value shapes

```yaml
bots:
  {
    id,
    name?,
    role,
    model: "provider/model",
    description,
    access: read-only|worktree-write,
    system,
    aliases: [],
    skills: [],
    tools: [],
    mcps: [],
    enabled,
  }
skills: { id, name?, description, body, enabled }
tools: { id, description, command, args: ["{{name}} templates"], env: { VAR: ENV_NAME }, enabled }
mcps: { id, description, command?, args: [], url?, env: { VAR: ENV_NAME }, headers: { Header: ENV_NAME }, enabled }
pipelines: { id, description, enabled, steps: [Step] }
cron:
  {
    id,
    description,
    schedule?: "<cron expr> | every 2h | once <ISO date>",
    timezone?,
    enabled,
    concurrency: skip|parallel,
    catchUp,
    action: { kind: pipeline, pipeline, repo?, prompt, facts? }
          | { kind: agent, bot, prompt, skills?, workdir?, repo? }
          | { kind: probe, probe, with?, repo? },
  }
webhooks:
  {
    id,
    description,
    secret?: ENV_NAME,
    verify?: { kind: hmac-sha256, header, prefix } | { provider: "<ext>.<name>" },
    parser?: "<ext>.<name>",
    deliveryHeader?,
    filter,
    actions: [ { emit, payloadMap?, key?, filter? } | { pipeline, repo?, prompt, facts?, filter? } | { cron, filter? } ],
    enabled,
  }
Step:
  {
    id,
    kind,
    stage?,
    needs: [],
    bot?,
    prompt,
    commit?,
    verdict?,
    emit?,
    resume,
    skills: [],
    tools: [],
    mcps: [],
    until?: EventRef | [EventRef],
    failOn?: EventRef | [EventRef],
    poll?: { every, probe, with },
    react: [ { event, match, bot, prompt, commit?, push? } ],
    with: {},
    on: { fail?: LoopRule, changes?: LoopRule },
  }
LoopRule: { goto, prompt, commit?, maxLoops?, exhausted? }
EventRef: { event: "<ext>.<name> | quest.* | custom.*", match: { "payload.field": "value or {{template}}" } }
```

- `env`/`headers` values name variables in the daemon environment (`~/.arise/.env`), never secret values.
- Core step kinds: `agent`, `shell`, `approval`, `wait`, `notify`. Every other kind comes from an extension and is namespaced (`github.open-pr`, `code.plan`, ...). The removed `watchers:` key is rejected with a migration message.
- Templates (`{{name}}`, `{{a|b}}` fallbacks) resolve quest facts, `quest.id|title|prompt|branch`, `title`, `prompt`, `branch`, and in `react` prompts `event.<field>`. Cron job prompts add `{{date}} {{time}} {{job}} {{repo}} {{title}}`.

## Extensions

- `GET /api/extensions?repo=` → `{ "items": [ExtensionView] }` with `{ "id", "source": "bundled|user|project", "status": "active|disabled|invalid", "enabled", "description", "problems": string[], "requiredEnv", "missingEnv", "steps", "probes", "events", "webhooks", "config", "rawConfig", "running", "runtimeError", "dir" }`. `repo` adds that project's `.arise/extensions`.
- `GET /api/extensions/:id` → one `ExtensionView`.
- `PATCH /api/extensions/:id` body `{ "enabled": boolean }` (scope as for registries) writes `extensions.<id>.enabled` in `config.yaml` and reloads. → `{ "ok", "reloadProblems", "extension" }`.
- `PUT /api/extensions/:id/config` body `{ "value": object }` validates against the extension's `configSchema` (`422` with `problems`) and stores it under `extensions.<id>` (keeping `enabled`).

## Cron

- `GET /api/cron` → `{ "items": [{ "key", "id", "repoId", "repoName", "source", "path", "schedule", "timezone", "enabled", "concurrency", "catchUp", "action", "temp": { "questId", "stepId" }|null, "running", "nextRunAt": number|null, "upcoming": number[], "lastRun": CronRun|null, "problems" }] }`. Temporary jobs created by `wait.poll` appear with `temp` set and cannot be toggled.
- `POST /api/cron/:id/run` runs the job now, even when disabled, and waits up to 3 s → `{ "ok", "runId", "run": CronRun|null }`. `:id` is a key or an id; project jobs use `<repoId>:<id>`.
- `GET /api/cron/:id/runs?limit=` → `{ "key", "runs": [CronRun] }`, `CronRun = { "id", "jobKey", "jobId", "trigger": "scheduled|manual|webhook|quest", "status": "running|success|fail|skipped", "startedAt", "finishedAt", "detail", "events" }`.
- Create, edit, enable/disable and delete through the registry routes under `/api/cron/:id` (`PUT`, `PATCH { enabled }`, `DELETE`).

## Webhooks API

- `GET /api/webhooks` → `{ "items": [{ "id", "source", "path", "repo", "enabled", "description", "route": "/hooks/<id>", "url": "string|null", "secretEnv", "secretSet", "verify", "parser", "filter", "actions", "lastDelivery", "problems" }] }`; `url` needs a public tunnel URL.
- `GET /api/webhooks/:id/deliveries?limit=` → `{ "deliveries": [{ "id", "webhook_id", "received_at", "status": "ok|ignored|rejected|duplicate|error", "detail", "events", "actions" }] }`.
- `POST /api/webhooks/:id/test` body `{ "payload": any, "headers"?: object }` runs the router without signature verification or delivery dedupe → `{ "ok", "status", "body", "outcome", "events", "actions" }`.
- CRUD through the registry routes under `/api/webhooks/:id`.

## Config

### `GET /api/config/schema`

JSON Schema (draft-07, inlined, no `$ref`) generated from the config Zod schema. Each property carries `type`, `default` and `enum` where relevant.

### `GET /api/config?scope=&repo=`

```json
{ "scope": "user|project", "repo": "repoId|null", "path": "/abs/config.yaml", "exists": true, "value": { "...file content" }, "effective": { "...fully defaulted config" } }
```

`effective` is the user file alone for `scope=user` without `repo`, otherwise user merged with project (project wins, deep merge, arrays replaced).

### `PUT /api/config?scope=&repo=`

Body `{ "value": { ...partial config } }`. Validated against the schema (`422` with `problems`). Top-level keys that are not config keys already in the file are kept; `extensions.<id>` blocks are part of the schema and are replaced as given (use `PUT /api/extensions/:id/config` to change one). Response `{ "ok": true, "path", "reloadProblems": [], "config": <GET /api/config response> }`.

## Keys

Stored in `~/.arise/.env` with mode `0600`. Values are never returned.

- `GET /api/keys` → `[{ "name": "GITHUB_TOKEN", "redacted": "gh…9f", "length": 40 }]` (values of 8 characters or fewer are fully masked).
- `PUT /api/keys/:name` body `{ "value": string }` (single line, name `^[A-Za-z_][A-Za-z0-9_]*$`) → `{ "ok": true, "name", "created": boolean }`. Also updates the daemon environment.
- `DELETE /api/keys/:name` → `{ "ok": true, "name" }`, `404` if absent.

## Logs

The daemon writes JSON lines to `~/.arise/logs/daemon.log` (rotated at 5 MB, 3 files kept).

### `GET /api/logs?level=&tail=`

`level`: `trace|debug|info|warn|error|fatal` (minimum level, default all). `tail`: 1..5000 (default 200).

```json
{ "path": "/abs/daemon.log", "entries": [{ "ts": 0, "level": "info", "msg": "text", "fields": { "repo": "x" } }] }
```

### `GET /api/logs/stream?level=` (SSE)

Events: `ready`, `log` (one entry as above), `ping` every 15 s.

## Analytics

### `GET /api/analytics?from=&to=&groupBy=&repo=`

`from`/`to`: epoch ms or ISO date (default last 30 days to now). `groupBy`: `day|bot|model|pipeline|step` (default `day`).

```json
{
  "from": 0,
  "to": 0,
  "groupBy": "day",
  "rows": [{ "key": "2026-11-17", "usd": 1.2, "tokens": 34000, "runs": 7 }],
  "total": { "usd": 1.2, "tokens": 34000, "runs": 7 }
}
```

Rows are ordered by key for `day`, by cost descending otherwise. Costs recorded before this version have `model` and `step` `"unknown"`.

## Sessions

### `GET /api/sessions?q=&questId=&repo=&limit=`

OpenCode sessions grouped from recorded agent runs, newest first. `q` searches session id, quest id, title, step, bot, model and pipeline (case-insensitive). `limit` 1..1000 (default 200).

```json
[{ "sessionId", "questId", "questTitle", "repoId", "pipeline", "step": "string|null", "bot": "string|null", "model": "string|null", "runs": 2, "usd": 0.3, "tokens": 900, "firstAt": 0, "lastAt": 0 }]
```

Older quests contribute their stored session ids with `runs: 0`. Load the content with `GET /api/quests/:questId/transcript` and pick the matching `sessionId`.

## Models and providers

- `GET /api/models` → `{ "settings": [{ "agent", "role", "model", "overridden" }], "available": [{ "ref", "provider", "name" }] }`
- `POST /api/models` body `{ "agent": string|"all", "model": "provider/model" }` → `{ "message" }`
- `POST /api/models/reset` → `{ "message" }`
- `GET /api/providers` → `[{ "id", "name", "connected", "methods": [{ "id", "kind": "key|oauth", "label" }] }]`
- `POST /api/providers/:id/key` body `{ "key" }` → `{ "ok": true }`
- `POST /api/providers/:id/oauth` body `{ "methodId" }` → `{ "attemptId", "url", "instructions", "needsCode" }`
- `GET /api/providers/:id/oauth/:attempt` → `{ "status": "pending|complete|failed|expired", "message"? }`
- `POST /api/providers/:id/oauth/:attempt/complete` body `{ "code"? }` → `{ "ok": true }`

## Webhook receiver (outside `/api`)

### `POST /hooks/:id`

Delivers a payload to the webhook registered as `:id`. The body is raw JSON. Verification follows the webhook definition: `hmac-sha256` over the raw body with the env var named by `secret`, compared to `verify.header` (after `verify.prefix`), or an extension provider (`verify.provider`). Responses: `401 bad signature`, `404 unknown webhook`, `400 invalid json`, `200 duplicate` (same `deliveryHeader` value seen before), `200 filtered`, `202 repo not registered`, `200 events <n>, actions <n>`, `500 <errors>`. Every delivery is recorded.

### `POST /webhooks/github`

Compatibility alias for `POST /hooks/github`, the webhook provided by the bundled github extension (secret `ARISE_WEBHOOK_SECRET`, header `x-hub-signature-256`).
