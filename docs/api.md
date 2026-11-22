# Arise daemon HTTP API

Base URL: `http://127.0.0.1:<ARISE_PORT>` (default port `7777`). Every route below lives under `/api` unless noted. The daemon only listens on loopback.

## Conventions

- Request and response bodies are JSON (`content-type: application/json`), except SSE streams (`text/event-stream`). A body sent without a content type is read as JSON. Every route validates its input with `@hono/zod-validator`; malformed input is `400 { "error": "<reason>" }`.
- One type source: `@arise/server/api` exports `AppType`, the type of the whole `/api` router. `@arise/client` wraps it as `hc<AppType>()` and the dashboard, CLI, MCP server and the Telegram client all call the daemon through it; there are no handwritten response types.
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

### `GET /api/health/doctor`

`{ "status": "ok|warn|fail", "at": number, "checks": [{ "id", "label", "status": "ok|warn|fail", "detail" }] }` with checks `daemon`, `database`, `disk`, `runtime`, `stuck`, `waiting`, `watchers`, `registry`, `stop`. `?cached=1` returns the last watchdog report when there is one. `POST /api/health/doctor/scan` runs the watchdog now (`{ "ok": true, "findings", "advanced", "watchers", "doctor" }`). See `docs/recovery.md`.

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
  "repoId": "uuid|null",
  "title": "first line of prompt",
  "branch": "arise/1234abcd|null",
  "worktree": "/path/or/null",
  "labels": { "repo": "my-repo", "team": "support" },
  "slug": "string|null",
  "stage": "step stage or id currently active",
  "activity": "active|idle|waiting_input",
  "status": "cleared|terminated|needs_input|awaiting_approval|waiting|working|idle|<built-in status hint>",
  "lane": "needs_you|working|waiting|ready|cleared",
  "needsHumanReason": "string|null",
  "pause": { "reason": "retry|quota|manual", "step": "build", "detail": "string", "until": 0, "at": 0 },
  "progress": [{ "id": "build", "status": "pending|running|success|fail|changes|wait|halted|timeout" }],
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

`repoId`, `branch` and `worktree` are `null` for a quest without a repository (`worktree` is then the scratch directory `~/.arise/workspaces/<quest-id>/` when the pipeline has an `agent` step). `labels` are the quest's key/value labels; a quest with a repo always has `repo: <name>`. `pause` is `null` unless the quest waits out a transient-error backoff or a semaphore queue (`retry`, display status `retrying`; `queued: true` marks the semaphore case) or a quota pause (`quota`, display status `paused`, `until` is `null` when it waits for you). `progress` lists the pipeline's steps in order with their status. `status` and `lane` are derived at read time from generic facts (blocked, approval wait, waiting steps, completion) and an optional status hint stored in the quest facts (`hint: { status, lane }`). `facts` is the per-quest key/value store that built-in features and script steps write to (for example `pr.number`, `pr.url` from GitHub); step outputs that an integration declares in `outputs` (such as `pr.number`) are stored in `step_outputs` and still appear in `facts` and in templates, while the engine's own state (pause, hint, counters, sessions) is not part of `facts` and the keys `pause`, `hint`, `rerun`, `retry.*`, `resume.*`, `quota.*`, `loops.*`, `wait.*`, `session.*`, `remind.*` and `alert.*` are reserved; `plan` is a view of the `plan.*` facts written by the built-in code planning step and is `null` for other pipelines.

### `POST /api/quests`

Body `{ "repo"?: string, "prompt": string, "pipeline"?: string, "facts"?: object, "labels"?: { [key]: string } }`. `labels` tag the quest for filtering and for `limits.byLabel`. `facts` seeds the quest facts (the built-in code planner reads `plan.mode`: `grill|direct|auto`; the orchestrator reads `intake.mode`: `interactive|autonomous`). Without `repo`, a pipeline that does not use git (no action with `requires: [repo]`) runs without a repository; a pipeline that needs git (for example `code-quest`) falls back to the workspace repository. `pipeline` defaults to the repo config's `pipeline`, else the default pipeline of the first enabled built-in (`intake`: the orchestrator clarifies the request and starts a child quest on the pipeline and repository it picks, `general` when nothing specific fits); unknown, disabled or invalid pipelines fail with `500`. Response `{ "id": string }`.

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
  "on": { "fail": "build", "changes": "build", "timeout": "build" },
  "status": "pending|running|success|fail|changes|wait|halted|timeout",
  "attempts": 1,
  "detail": "string|null",
  "updatedAt": 0,
  "enteredAt": 0,
  "loops": { "fail": 0, "changes": 0, "timeout": 0 },
  "retries": 0,
  "resumes": 0,
  "timeoutMin": 90,
  "maxWaitMin": null
}
```

`on`, `status` and `loops` keep the v1 key `changes` for the revise outcome. `kind` is `null` for orphan rows. `on` lists the goto targets of the loop rules, `enteredAt` is when the step last started running, `loops`, `retries` and `resumes` are its loop, transient-retry and automatic restart-resume counters, `timeoutMin` is the effective step timeout.

### `GET /api/quests/:id/timeline`

The quest's step transitions in order, read from `step_transitions` (`404` for an unknown quest):

```json
{ "transitions": [{ "id": 1, "stepId": "build", "from": "pending", "to": "running", "event": "start", "at": 0, "sinceStart": 0 }] }
```

`from` and `to` are step states (`pending|ready|running|succeeded|failed|retry_wait|paused|waiting|needs_human|skipped|cancelled`), `event` is the state-machine event that caused the transition (`start`, `outcome:success`, `failure:transient`, `reset:loop`, ...), `at` is epoch milliseconds and `sinceStart` is `at` minus the first transition. The dashboard draws one lane per step from this list.

### Quest actions

All return `{ "ok": true }` unless noted.

| Route                                    | Body                                                                                                                                                                      | Effect                                                                                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/quests/:id/signal`            | `{ "kind": "decide", "choice": string, "note"?: string }` or `{ "kind": "message", "text": string }` or `{ "kind": "resume" }` or `{ "kind": "stop", "reason"?: string }` | the four quest signals; `400` with the schema message for anything else. `decide` and `message` are the preferred routes; `approve`, `reject`, `answer`, `feedback`, `steer`, `resume`, `stop` and `retry` below stay as deprecated aliases |
| `POST /api/quests/:id/decide`            | `{ "choice": string, "note"?: string }`                                                                                                                                   | `decide`: approve a plan, gate or merge (`approve`), accept recommendations (`accept`), answer planning questions (`answer` with `note`)                                                                                                    |
| `POST /api/quests/:id/message`           | `{ "text": string }`                                                                                                                                                      | `message`: guidance for a blocked quest, feedback at a gate or plan, or a `quest.steer` event when nothing is waiting                                                                                                                       |
| `POST /api/quests/:id/approve`           | none                                                                                                                                                                      | `decide approve`: approve plan, approval gate or merge                                                                                                                                                                                      |
| `POST /api/quests/:id/reject`            | none                                                                                                                                                                      | `stop` with the reason `rejected by human`                                                                                                                                                                                                  |
| `POST /api/quests/:id/answer`            | `{ "text": string }`                                                                                                                                                      | `decide answer` with the text as `note`: answer planning questions                                                                                                                                                                          |
| `POST /api/quests/:id/feedback`          | `{ "text": string }`                                                                                                                                                      | `message`: ask for a plan revision, or request changes at an approval gate with `on.revise`                                                                                                                                                 |
| `POST /api/quests/:id/resume`            | `{ "text": string }`                                                                                                                                                      | resume a blocked quest with guidance                                                                                                                                                                                                        |
| `POST /api/quests/:id/steer`             | `{ "text": string }`                                                                                                                                                      | `message`: feedback to a waiting approval gate or plan; else nudge the resume step's bot                                                                                                                                                    |
| `POST /api/quests/:id/stop`              | none                                                                                                                                                                      | terminate                                                                                                                                                                                                                                   |
| `POST /api/quests/:id/retry`             | `{ "fromStart"?: true }`                                                                                                                                                  | continue from the failed, timed out or interrupted step; `fromStart` re-runs the whole pipeline; also resumes a paused quest now                                                                                                            |
| `POST /api/quests/:id/pause`             | `{ "reason"?: string }`                                                                                                                                                   | pause by hand: aborts the running step, freezes the quest clock (`maxMinutes` and elapsed time) and stays paused across restarts until unpaused                                                                                             |
| `POST /api/quests/:id/unpause`           | `{}`                                                                                                                                                                      | resume a paused quest from the interrupted step; the paused time is not counted                                                                                                                                                             |
| `POST /api/quests/:id/steps/:step/retry` | none                                                                                                                                                                      | reset the step and continue from it                                                                                                                                                                                                         |
| `POST /api/quests/:id/steps/:step/skip`  | `{ "reason"?: string }`                                                                                                                                                   | mark the step skipped (state `skipped`, detail `skipped: <reason>`) and continue                                                                                                                                                            |
| `POST /api/quests/:id/steps/:step/goto`  | `{ "text"?: string }`                                                                                                                                                     | reset the step and its dependents, continue from it with the text as guidance                                                                                                                                                               |
| `PUT /api/quests/:id/facts`              | `{ "facts": object, "replace"?: true }`                                                                                                                                   | merge facts (`null` deletes); with `replace` remove the others → `{ "ok", "changed": ["+new", "-gone", "edited"] }`                                                                                                                         |
| `POST /api/quests/:id/interrupt`         | `{ "reason"?: string }`                                                                                                                                                   | abort the running step (it ends as a timeout) → `{ "ok", "interrupted": boolean }`                                                                                                                                                          |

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

Only quests that have a repository (the endpoints answer `500` with `quest <id> has no repository` otherwise).

- `GET /api/quests/:id/worktrees` → `[{ "dir", "branch": "string|null", "head", "current": boolean, "usedBy": "questId|null" }]`
- `POST /api/quests/:id/worktree` body `{ "target": string, "confirm"?: boolean }` → `200 { "ok": true, "worktree", "branch" }`, `409 { "needsConfirm": true, "reasons": string[] }`, `422 { "error" }`.

### `GET /api/events` (SSE)

Events: `ready` (`{}`), `change` (`[{ "seq", "entity": "quests|costs|quest_events|quest_steps|quest_facts|step_state|step_outputs|quest_links|events|cron_runs|webhook_deliveries|watch_instances", "entity_id", "op": "insert|update|delete", "ts" }]`), `activity` (one activity line), `ping` every 15 s.

## Registries

Kinds: `bots`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`, `notifiers`. The built-in integrations ship their own registry folders (bots, pipelines, webhooks) and load as `builtin`; `GET /api/cron` and `GET /api/webhooks` are the richer list views described below; `GET /api/registry/entries/cron` and `GET /api/registry/entries/webhooks` return the generic registry list (`{ items: EntryView[], problems, warnings }`) that the dashboard editor uses (this replaces `?entries=1`). `POST /api/webhooks/:id/validate` validates a webhook entry without delivering anything. Every kind supports the same routes.

### Entry shape (`EntryView`)

```json
{
  "id": "reviewer",
  "source": "builtin|user|project",
  "enabled": true,
  "path": "/abs/path/of/winning/file",
  "value": { "...": "resolved definition, see value shapes" },
  "problems": ["validation problems that mention this entry"],
  "warnings": ["non-blocking notes that mention this entry"]
}
```

`source` and `path` come from the last layer that defines the entry. Layers are merged key by key, so a user file holding only `model:` overrides the builtin model and keeps the rest.

### `GET /api/<kind>?repo=`

`{ "items": [EntryView], "problems": [string], "warnings": [string] }` — `items` sorted by id; `problems` is every problem in the resolved registries, including files that failed to parse (those are not in `items`). `warnings` are non-blocking: today a cron job or webhook that delivers to a disabled notifier (that target is skipped at delivery time). Each entry also carries its own `warnings`, and cron and webhook views include them.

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

| kind            | body                                                                                                      | response                                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bots            | `{ "prompt"?: string, "skills"?: string[], "tools"?: string[], "mcps"?: string[] }` (extra step bindings) | `{ "ok": true, "bot", "model", "access", "skills": string[], "tools": string[], "mcps": string[], "system": string, "rendered": string }` or `{ "ok": false, ..., "error" }` |
| skills          | none                                                                                                      | `{ "ok": boolean (body non-empty), "id", "name", "description", "bodyChars": number }`                                                                                       |
| tools           | `{ "args"?: { [name]: string }, "timeoutMs"?: number (max 60000, default 15000) }`                        | `{ "ok", "exitCode": number                                                                                                                                                  | null, "timedOut", "durationMs", "stdout", "stderr", "argv": string[] }`; runs in a fresh temp dir with only `PATH`, `HOME` and the tool's env refs |
| mcps            | `{ "timeoutMs"?: number (default 10000) }`                                                                | `{ "ok": true, "tools": [{ "name", "description" }] }` or `{ "ok": false, "tools": [], "error" }`                                                                            |
| pipelines       | none                                                                                                      | `{ "ok", "problems", "nodes": [{ "id", "kind", "stage", "bot": string                                                                                                        | null, "waits": string[] }], "edges": [{ "from", "to", "kind": "needs                                                                               | fail | changes" }] }` |
| cron            | none                                                                                                      | `{ "ok", "problems", "nextRuns": number[] }`                                                                                                                                 |
| webhooks        | none                                                                                                      | `{ "ok", "problems" }` (also reports a `transform` script that cannot be found)                                                                                              |
| notifiers       | `{ "send"?: boolean }`                                                                                    | `{ "ok", "problems" }`; with `send` a test notification is delivered through the script                                                                                      |
| cron (template) | `{ "run"?: boolean, "params"?: { [name]: string } }`                                                      | `{ "ok", "problems" }`; with `run` the script runs once with those parameters and empty state (no instance, no delivery) and `result` shows how its output is read           |

### `POST /api/pipelines/:id/run`

Body `{ "repo"?: string, "prompt": string, "facts"?: object, "labels"?: object }`. Response `{ "id": questId }`.

### Value shapes

```yaml
bots:
  {
    id,
    name?,
    role,
    model: "provider/model",
    description,
    access: read-only|worktree-write (deprecated; use permissions.workspace: read|write),
    system,
    aliases: [],
    fallbackModels: [],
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
    schedule?: "<cron expr> | every 2h | in 30m | <ISO date> | daily at 09:00 | weekdays at 09:00 | ...",
    timezone?,
    enabled,
    concurrency: skip|parallel,
    catchUp,
    deliver: [local | telegram | <notifier id>],
    action: { kind: pipeline, pipeline, repo?, prompt, facts? }
          | { kind: agent, bot, prompt, model?, skills?, workdir?, repo? }
          | { kind: script, run, args?, env?, timeoutSec?, repo? },
  }
webhooks:
  {
    id,
    description,
    secret?: "${KEY}" | ENV_NAME,
    signature?: github|gitlab|generic|none,
    signatureHeader?, signaturePrefix?,
    verify?: { kind: hmac-sha256, header, prefix } | { provider: "<integration>.<name>" },   (legacy)
    parser?: "<integration>.<name>",
    deliveryHeader?,
    events: [],  eventHeader?,
    filter,
    transform?: "<script>" | { run, args?, env?, timeoutSec? },
    prompt?: "template with {dot.path}",
    actions: [ { emit, payloadMap?, key?, filter? } | { pipeline, repo?, prompt, facts?, filter? } | { cron, filter? }
             | { agent, prompt?, skills?, model?, workdir?, repo?, filter? } ],
    deliver: [local | telegram | <notifier id>],
    deliverOnly,
    coalesce?: { key, windowSec, maxWaitSec? },
    rateLimitPerMin?,
    enabled,
  }
notifiers: { id, description, run, args, env, timeoutSec, events: [needs_human|quest.completed|failed|info|question|review] (the legacy `cleared` still matches `quest.completed`), enabled }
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
    run?, args: [], env: {}, timeoutSec?, every?,   (kind: script only)
    timeoutMin?, idleMin?, maxWaitMin?, remindMin?, retry?: { max?, backoffSec? },
    until?: EventRef | [EventRef],
    failOn?: EventRef | [EventRef],
    poll?: { every, probe, with },
    react: [ { event, match, bot, prompt, commit?, push? } ],
    with: {},
    on: { fail?: LoopRule, revise?: LoopRule, timeout?: LoopRule },   (v1 `changes` is read as `revise`)
  }
LoopRule: { goto, prompt, commit?, maxLoops?, exhausted? }
EventRef: { event: "<ext>.<name> | quest.* | custom.*", match: { "payload.field": "value or {{template}}" } }
```

- `env`/`headers` values name variables in the daemon environment (`~/.arise/.env`), never secret values.
- Core step kinds: `agent`, `shell`, `approval`, `wait`, `notify`, `script`. Built-in integrations add namespaced kinds (`github.open-pr`, `code.plan`, ...). The removed `watchers:` key is rejected with a migration message.
- Templates (`{{name}}`, `{{a|b}}` fallbacks) resolve quest facts, `quest.id|title|prompt|pipeline|ref`, `title`, `prompt`, step outputs `steps.<id>.outputs.<field>`, `{{repo.diff}}` (empty without a repo; `{{diff}}` is a deprecated alias), and for quests with a repo `{{branch}}`, `{{quest.branch}}` and `{{repo.branch}}`. In `react` prompts `event.<field>`. Cron job prompts add `{{date}} {{time}} {{job}} {{repo}} {{title}}`.

## Integrations

The built-in features (GitHub, code, Telegram). Nothing here is user-extensible; users add behaviour with scripts, see `docs/scripts.md`.

- `GET /api/integrations?repo=` → `{ "items": [IntegrationView] }` with `{ "id", "status": "active|disabled|invalid", "enabled", "description", "problems": string[], "requiredEnv", "missingEnv", "steps", "probes", "events", "webhooks", "config", "rawConfig", "running", "runtimeError", "dir" }`.
- `GET /api/integrations/:id` → one `IntegrationView`.
- `PATCH /api/integrations/:id` body `{ "enabled": boolean }` (scope as for registries) writes `modules.<id>.enabled` in `config.yaml` and reloads. → `{ "ok", "reloadProblems", "integration" }`.
- `PUT /api/integrations/:id/config` body `{ "value": object }` validates against the integration's config schema (`422` with `problems`) and stores it under `modules.<id>` (keeping `enabled`). The legacy `integrations.<id>` and `extensions.<id>` sections are still read (with a deprecation warning at startup) and are rewritten to `modules.<id>` on write and by `arise migrate-config`.

## Scripts

- `POST /api/scripts/test` body `{ "run": string, "kind": "step|cron|webhook|notify", "input"?: object, "args"?: string[], "env"?: object, "timeoutSec"?: number, "repo"?: string }` runs a script exactly as arise would (relative paths search `<repo>/.arise/scripts` then `~/.arise/scripts`; `env` values may use `${KEY}`) and returns `{ "ok", "result": { "kind": "silent" } | { "kind": "text", "text" } | { "kind": "json", "value" } | { "kind": "failed", "detail" } }`. `input` holds the surface fields sent on stdin besides `protocol` and `kind`. Backs `arise script test`.
- `GET /api/notifier-results` → `{ "<notifier id>": { "at", "ok", "detail" } }`, the last delivery of every notifier script.
- Notifiers are a registry kind: CRUD and `POST /api/notifiers/:id/test` (body `{ "send"?: true }`: validate, and with `send` deliver a test notification) work like the other kinds.

## Cron

- `GET /api/cron` → `{ "items": [{ "key", "id", "repoId", "repoName", "source", "path", "schedule", "timezone", "enabled", "concurrency", "catchUp", "deliver", "action", "temp": { "questId", "stepId" }|null, "running", "nextRunAt": number|null, "upcoming": number[], "lastRun": CronRun|null, "problems" }] }`. Temporary jobs created by a waiting step's watch appear with `temp` set and cannot be toggled.
- `POST /api/cron/:id/run` runs the job now, even when disabled, and waits up to 3 s → `{ "ok", "runId", "run": CronRun|null }`. `:id` is a key or an id; project jobs use `<repoId>:<id>`.
- `GET /api/cron/:id/runs?limit=` → `{ "key", "runs": [CronRun] }`, Schedules accept a cron expression, `every 30m|2h|1d`, `in 30m` (one run, counted from when the job was created or its schedule edited), an ISO timestamp (one run), `daily at 09:00`, `weekdays at 09:00`, `weekends at 09:00`, `every monday at 09:00` and `hourly`. Actions: `pipeline`, `agent` (`bot`, `prompt`, `model`, `skills`, `workdir`, `repo`) and `script` (`run`, `args`, `env`, `timeoutSec`, `repo`). `deliver` lists `local`, `telegram` and notifier ids (default `[local]`).
- `CronRun = { "id", "jobKey", "jobId", "trigger": "scheduled|manual|webhook|quest", "status": "running|success|fail|skipped", "startedAt", "finishedAt", "detail", "events" }`.
- Create, edit, enable/disable and delete through the registry routes under `/api/cron/:id` (`PUT`, `PATCH { enabled }`, `DELETE`).

## Watches API

Watch templates are cron jobs with `params`, `ttlMin` or `instances` (`/api/cron`); `GET /api/watchers` lists the startable ones (shape `{ id, description, run, args, env, timeoutSec, params: [{ name, description, required, default? }], every, ttlMin, deliver, background: [{ params, every? }], enabled }`). Instances:

- `GET /api/watches?status=&quest=&watcher=` → `{ "items": [WatchView] }` (`status` is `active|stopped|expired|failed`).
- `POST /api/watches` body `{ "watcher": string, "params"?: { [name]: string }, "ttlMin"?: number, "every"?: "30s", "quest"?: questId|prefix, "session"?: openCodeSessionId, "deliver"?: string[], "origin"?: "agent"|"user" }` → `{ "ok", "created": boolean, "watch": WatchView }`. `400` for unknown or missing parameters, a bad interval (minimum 5s) or both `quest` and `session`; `404` for an unknown watcher or quest; `409` for a disabled watcher or an ended quest. The same watcher, parameters and binding again refreshes the TTL and interval (`created: false`).
- `GET /api/watches/:id` (a unique id prefix works), `DELETE /api/watches/:id` (on-demand: deleted; background: paused as `stopped`), `POST /api/watches/:id/run` (run once now, waits up to 3 s → `{ "ok", "runId", "run" }`), `POST /api/watches/:id/resume` body `{ "ttlMin"?: number }` (reactivate a finished instance), `POST /api/watches/:id/reset` (clear the stored state so the next run records a fresh baseline).
- `GET /api/watches/:id/runs?limit=` → `{ "id", "runs": [{ "id", "status": "running|success|silent|done|fail", "startedAt", "finishedAt", "detail", "events" }] }`.
- `WatchView = { id, short, watcherId, params, origin: "background|agent|user", questId, questTitle, sessionId, deliver: string[]|null, everyMs, expiresAt: number|null, state, status, stopReason, lastRunAt, lastError, runs, failures, unhealthyAt, createdAt, updatedAt, running, watcherKnown, nextRunAt, lastRun, health: { state: "ok|idle|stale|failing|failed", unhealthy, lastOkAt, detail } }`.

## Webhooks API

- `GET /api/webhooks` → `{ "items": [{ "id", "source", "path", "repo", "enabled", "description", "route": "/hooks/<id>", "url": "string|null", "secretEnv", "secretSet", "verify", "signature", "signatureHeader", "parser", "events", "filter", "transform", "prompt", "deliver", "deliverOnly", "coalesce", "rateLimitPerMin", "actions", "lastDelivery", "problems" }] }`; `url` needs a public tunnel URL.
- `GET /api/webhooks/:id/deliveries?limit=` → `{ "deliveries": [{ "id", "webhook_id", "received_at", "status": "ok|ignored|rejected|duplicate|error|accepted|coalesced", "detail", "events", "actions" }] }`.
- `POST /api/webhooks/:id/test` body `{ "payload": any, "headers"?: object }` runs the router synchronously without signature verification, rate limit or delivery dedupe → `{ "ok", "status", "body", "outcome", "events", "actions" }`.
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

Body `{ "value": { ...partial config } }`. Validated against the schema (`422` with `problems`). Top-level keys that are not config keys already in the file are kept; `integrations.<id>` blocks are part of the schema and are replaced as given (use `PUT /api/integrations/:id/config` to change one). Response `{ "ok": true, "path", "reloadProblems": [], "config": <GET /api/config response> }`.

## Keys

Stored in `~/.arise/.env` with mode `0600`. Values are never returned. This is the only place the daemon writes `.env`, and only when you call it; the daemon never edits `process.env` (keys live in its `SecretsPort`) and never rewrites `.env` on its own.

- `GET /api/keys` → `[{ "name": "GITHUB_TOKEN", "redacted": "gh…9f", "length": 40 }]` (values of 8 characters or fewer are fully masked).
- `PUT /api/keys/:name` body `{ "value": string }` (single line, name `^[A-Za-z_][A-Za-z0-9_]*$`) → `{ "ok": true, "name", "created": boolean }`. Also updates the daemon secrets in memory.
- `DELETE /api/keys/:name` → `{ "ok": true, "name" }`, `404` if absent.

## Logs

The daemon writes JSON lines to `~/.arise/logs/daemon.log` (rotated at 5 MB, 3 files kept).

Lines written while a job, a step, an agent run or a script runs carry correlation fields in `fields`: `quest_id`, `labels` (the quest's key/value labels), `step_id`, `attempt`, `run_id` and `job_id`, whichever apply. `run_id` is a per-run id on step lines and the runtime's run id on agent lines. Filter a quest's whole history with `quest_id`.

### `GET /api/logs?level=&tail=`

`level`: `trace|debug|info|warn|error|fatal` (minimum level, default all). `tail`: 1..5000 (default 200).

```json
{ "path": "/abs/daemon.log", "entries": [{ "ts": 0, "level": "info", "msg": "text", "fields": { "repo": "x" } }] }
```

### `GET /api/logs/stream?level=` (SSE)

Events: `ready`, `log` (one entry as above), `ping` every 15 s.

## Metrics

### `GET /api/metrics?format=json|prometheus`

Runtime metrics (default `format=json`; any other value is `400`).

```json
{
  "families": [
    {
      "name": "arise_jobs_total",
      "help": "text",
      "kind": "counter|gauge|histogram",
      "samples": [{ "name": "arise_jobs_total", "labels": { "kind": "quest.run", "outcome": "ok" }, "value": 3 }]
    }
  ]
}
```

`format=prometheus` returns the same data in the Prometheus text exposition format (`text/plain; version=0.0.4`). Counters and histograms are kept in memory and restart from zero with the daemon; the queue and cost families are read from the database on each request.

| Family                           | Kind      | Labels                    | Meaning                                                                           |
| -------------------------------- | --------- | ------------------------- | --------------------------------------------------------------------------------- |
| `arise_queue_depth`              | gauge     | `kind`, `state`           | Jobs in the durable queue; `state` is `ready`, `scheduled`, `running` or `failed` |
| `arise_jobs_total`               | counter   | `kind`, `outcome`         | Jobs executed; `outcome` is `ok`, `retry` or `failed`                             |
| `arise_job_run_seconds`          | histogram | `kind`                    | Time a job handler ran                                                            |
| `arise_job_wait_seconds`         | histogram | `kind`                    | Time between a job being due and being claimed                                    |
| `arise_step_retries_total`       | counter   | `error_kind`              | Step failures that led to a retry or quota pause, by StepError kind               |
| `arise_trigger_suppressed_total` | counter   | `trigger`, `reason`       | Trigger firings dropped; `reason` is `dedupe` or `rate_limit`                     |
| `arise_guardrail_blocks_total`   | counter   | `guardrail`, `point`      | Guardrail decisions that blocked work                                             |
| `arise_cost_usd_total`           | counter   | `agent`, `model`, `label` | Agent spend; `label` is `key=value` of a quest label, empty for a quest with none |
| `arise_cost_tokens_total`        | counter   | `agent`, `model`, `label` | Agent tokens, same labels                                                         |

A quest with several labels appears under each of its labels in the cost families, so sum over `agent` and `model` for a single label, not over `label`.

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

- `GET /api/models` → `{ "available": [{ "ref", "provider", "name" }] }`
- `GET /api/providers` → `[{ "id", "name", "connected", "methods": [{ "id", "kind": "key|oauth", "label" }] }]`
- `POST /api/providers/:id/key` body `{ "key" }` → `{ "ok": true }`
- `POST /api/providers/:id/oauth` body `{ "methodId" }` → `{ "attemptId", "url", "instructions", "needsCode" }`
- `GET /api/providers/:id/oauth/:attempt` → `{ "status": "pending|complete|failed|expired", "message"? }`
- `POST /api/providers/:id/oauth/:attempt/complete` body `{ "code"? }` → `{ "ok": true }`

## Webhook receiver (outside `/api`)

### `POST /hooks/:id`

Delivers a payload to the webhook registered as `:id`. The body is raw JSON (any body when the route has a `transform`). The checks that run before the response, in order: per-route rate limit, signature, JSON parse, `events` filter, delivery-id dedupe, `filter`. Responses: `429 rate limited`, `401 bad signature`, `404 unknown webhook`, `400 invalid json`, `200 event not subscribed`, `200 duplicate`, `200 filtered`, and `202 accepted` once the work (transform, actions, agent, deliveries) has been queued; `202 coalesced (<n> pending)` when the route coalesces bursts. The queued work finishes in the background and updates the delivery record (`ok`, `ignored`, `error`). Signature schemes (`signature:`): `github` (`X-Hub-Signature-256`), `gitlab` (`X-Gitlab-Token` equals the secret), `generic` (HMAC-SHA256 hex in `signatureHeader`, default `x-signature`, after `signaturePrefix`), `none`; the legacy `verify: { kind: hmac-sha256 }` and `verify: { provider }` forms still work. `secret` is `${KEY}` (a key from `~/.arise/.env`) or an env var name. See `docs/scripts.md`.

The webhook shipped with the built-in GitHub integration is `POST /hooks/github` (secret `ARISE_WEBHOOK_SECRET`, header `x-hub-signature-256`, parser `github.hooks` from the built-in GitHub integration). The old `POST /webhooks/github` alias was removed; `ensureWebhook` re-registers existing repository hooks at `/hooks/github` when the tunnel URL changes.

## Pack API

See [Packs](packs.md) for the trust/configuration model. Pack routes use the daemon's existing loopback HTTP API:

- `GET /api/packs?repo=...`: effective builtin/user/project catalog, origin, config schema and permissions.
- `POST /api/packs/inspect` (`source`, optional `scope`, `repo`), `POST /api/packs/update` (`id`, scope), `POST /api/packs/restore` (scope): stage and return a token, script/manifest changes and trust report; no execution/activation.
- `POST /api/packs/install` (`token`, `confirm` equal to that token): activate reviewed content, then reload. `POST /api/packs/cancel` (`token`) discards it.
- `GET /api/packs/outdated`, `GET /api/packs/verify`: scoped update/integrity reports.
- `GET /api/packs/:owner/:name`, `PUT /api/packs/:owner/:name/settings` (`enabled`, `config`), `DELETE /api/packs/:owner/:name`: inspect, configure or remove a pack. Mutations accept `scope=user|project`, `repo`; removal optionally accepts `force=true`.
- `GET /api/packs/search?q=...&index=...&github=true`: GitHub topic/custom index discovery.
- `POST /api/packs/validate`, `/api/packs/test`, `/api/packs/publish`: local daemon-machine `path`; publish additionally accepts `tag`, `dryRun` and never pushes.
