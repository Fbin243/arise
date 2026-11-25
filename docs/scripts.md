# Scripts and automation

Extend arise with executable files and YAML, not dynamically loaded application code. Keep files in `~/.arise/` or a managed repository's `.arise/`. Scripts run with the daemon's privileges and are not sandboxed; review scripts and packs before running them.

## Shared protocol

Arise sends one JSON object on stdin containing `protocol: 1`, a `kind` and surface-specific fields. Kinds are `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`.

The runner sets `ARISE_PROTOCOL=1`, `ARISE_KIND`, `ARISE_HOME`, `ARISE_FEATURES=retry`. The adapter supplies the daemon's inherited environment; configured `env` entries additionally resolve secret references. Script/channel environment configuration accepts a list of names or a map of names to `${SECRET_NAME}` references, never literal secret values.

Relative files are resolved using the declaring layer's `scripts/`, then the user's `scripts/`; `scripts/name.py` can be relative to the layer root. Executable files run directly; non-executable supported extensions use an interpreter. The working directory depends on the surface (quest workdir, repository or arise home).

On exit zero:

- Empty stdout or exactly `[SILENT]` means silent output.
- A JSON object is structured output interpreted by the caller.
- Anything else is text.

Write diagnostics to stderr, not stdout. Output is capped at 1,000,000 bytes. Nonzero exit or timeout is a failure with a diagnostic tail. Exit `75` requests a transient retry where supported. Timeouts terminate the process, escalating from SIGTERM to SIGKILL. The shared default is 300 seconds; channel default is 30 seconds.

Test using the same runner:

```bash
arise script test report.py --kind cron --input input.json
arise script test report.py --kind step --repo /path/to/project --arg daily --env TOKEN='${REPORT_TOKEN}'
```

The test runs the file and shows its parsed output; it does not apply all surface-specific side effects.

## Pipeline steps

```yaml
steps:
  - id: report
    uses: script
    timeout: 5m
    with:
      run: report.py
      args: ["{{ quest.id }}"]
      env: [REPORT_TOKEN]
      every: 1m
```

Input contains `quest` (`id`, `title`, `prompt`, `ref`, `plan`, repository integration fields when available), `step: { id }`, `dir`, `facts`, `entering`, `input`. `entering` distinguishes the initial execution from a waiting poll. `input` contains the step's input when supplied.

Example output:

```json
{
  "outcome": "success",
  "detail": "Report ready",
  "outputs": { "summary": "Three findings" },
  "facts": { "report.ready": true },
  "events": [{ "name": "custom.report.ready", "payload": { "count": 3 }, "key": "report-42" }],
  "notify": "Report ready"
}
```

`outcome` defaults to `success`; allowed values are `success`, `fail`, `revise`, `wait`, `retry`. Unknown outcomes fail. `facts` merges into quest facts (`null` removes a key). `outputs` is read by downstream templates as `steps.report.outputs.summary`. Optional `repo` switches the quest's repository. Event names must satisfy the event bus's namespace/schema rules; use `custom.*` for unregistered custom events.

`wait` reruns the script at `with.every` (default `60s`) until another outcome is returned. `retry` uses infrastructure backoff. Silent/text output succeeds (text becomes detail). `with.timeout` overrides the process deadline; otherwise a positive step `timeout` supplies it, falling back to the shared default.

For a simple shell command use `uses: script` with `with: { shell: "bun test" }`. Choose exactly one of `run` or `shell`; `shell` is a single command line, not embedded source code.

## Cron

`cron/daily-report.yaml`:

```yaml
schedule: daily at 09:00
timezone: UTC
concurrency: skip
catchUp: false
then:
  uses: script
  with:
    run: daily-report.py
    env: [REPORT_TOKEN]
deliver: [local]
```

Schedules accept cron expressions, `every 2h`, `in 30m`, ISO timestamps, `hourly`, `daily at 09:00`, `weekdays at 09:00`, `weekends at 09:00`, `every monday at 09:00`. Omit `schedule` for manual-only jobs.

`then` invokes an action: for example `pipeline.start` with `pipeline`, `repo`, `prompt`; `agent` with `agent`, `prompt`, optional `model`, `skills`; or `script`. Approval and wait actions cannot run from `then`.

Cron script input includes `job: { id, key, trigger }`, `state`, `now` (ISO), `repo`. Structured output uses the script action's fields, plus `state` (persist for next run; null clears it) and `start` (below). Text and `notify` can be delivered to `local`, `telegram` or configured channel ids. Local cron output is written under `~/.arise/cron/output/`.

`enabled: false` disables scheduling, not manual runs. `concurrency: skip` records overlap as skipped; `parallel` allows overlap. `catchUp: true` replays a missed run after downtime.

```bash
arise cron list
arise cron run daily-report
arise cron history daily-report
arise cron disable daily-report
arise cron enable daily-report
```

## Watchers

Standalone watcher files use `watchers/<id>.yaml`:

```yaml
run: monitor.py
every: 1m
expires: 2h
params:
  type: object
  properties:
    target: { type: string }
  required: [target]
emits: [custom.monitor.changed]
```

Other fields are `description`, optional `then`, `instances`, `deliver`, `enabled`. A cron script with `params`, `instances` or `expires` also defines a watch template: cron `params` is a list of `{ name, description?, required?, default? }`, whereas standalone watcher `params` is JSON Schema.

Instances, not templates, execute. `instances: [{ params: { target: example } }]` declares background instances. On-demand instances may bind to a quest or a recorded agent session:

```bash
arise watch watchers
arise watch add monitor --param target=example --every 1m --ttl 120
arise watch ls --all
arise watch run <id>
arise watch runs <id>
arise watch reset <id>
arise watch rm <id>
```

`watch add` also accepts `--quest`, `--session`, `--here` (reads `OPENCODE_SESSION_ID`), `--deliver`, `--agent`. CLI `--ttl` is minutes; configuration `expires` is a duration.

Watch input includes `watcher`, `params`, `state`, `now`, `instance: { id, origin, questId, sessionId, expiresAt }`. Extra environment includes `ARISE_WATCH_ID`, `ARISE_WATCHER`, optional `ARISE_QUEST_ID` and parameter variables.

Return `state`, `events`, `notify`, `start`, optional `done: true`. Missing `state` leaves it unchanged; null clears it. `done` ends the instance. Text is delivered directly. Notifications go to the bound quest/session and explicit delivery targets; unbound watches use the template's targets. Session delivery uses the session's recorded runtime owner.

Cron and watch scripts can return:

```json
{
  "start": [
    {
      "pipeline": "daily-report",
      "prompt": "Prepare the report",
      "facts": { "report.date": "2026-11-25" },
      "labels": { "team": "support" },
      "dedupeKey": "daily-report-2026-11-25"
    }
  ]
}
```

Start entries accept optional `repo`, `pipeline`, `facts`, `labels`, `dedupeKey`; `prompt` is required. A repeated dedupe key is skipped. Without `pipeline` the entry goes through `routes:` as an autonomous request; use an explicit pipeline for predictable automation.

## Webhooks

`webhooks/report.yaml`:

```yaml
verify:
  token: { secret: REPORT_HOOK_TOKEN, header: x-token }
match: { body.action: ready }
parser: parse-report.py
then:
  - uses: pipeline.start
    with:
      pipeline: daily-report
      prompt: "Report for {{ event.body.title }}"
```

Send to the separate webhook listener at `POST /hooks/report`, not the API port. `verify` supports `hmac-sha256`, `token` or a registered provider; see [Configuration](config.md). No verification is configured when `verify` is omitted, so configure it before exposing ingress.

Public event payloads are `{ body, headers, query?, repo }`. Header names are lowercase. `match` uses relative paths (`body.action`); templates use `event.body.title`, `event.headers`, `event.repo`. Event metadata uses separate roots `eventName`, `eventSource`, `eventKey`.

A parser script receives `webhook: { id }`, `headers`, `raw`, `body`; `ARISE_HOOK_ID` is set. It can return:

- `{ body, repo?, events?, notify? }`: replace the body and optionally select a repository, emit events or notify delivery targets.
- `{ ignore: true }` or silent output: ignore the delivery.
- A plain object without those control keys: use it as the new body.
- Text: use `{ text: "..." }` as the new body.

`parser` may instead name a built-in provider. Parsing precedes `then` action execution; admission filters run before parsing. Each `then` entry may have `when` and `match`.

`events`/`eventHeader` select provider event names. `deliveryHeader` enables delivery-id dedupe. `rateLimit: 60/m` limits admission. `coalesce: { key: "{{ event.body.id }}", window: 10s, maxWait: 1m }` groups bursts. `deliverOnly: true` sends the rendered `prompt` to `deliver` targets without running actions.

Admission finishes before `202`; work completes asynchronously. Use the dashboard delivery history or `GET /api/webhooks/:id/deliveries`. The authenticated `POST /api/webhooks/:id/test` bypasses signature checking and waits for processing.

## Triggers and events

`triggers/ready.yaml`:

```yaml
when: custom.report.ready
match: { count: 3 }
then:
  uses: channel.send
  with: { message: "Ready: {{ event.count }}" }
```

Triggers fan out: all matching triggers can execute. `if` is an expression alternative to `match`; do not supply both. Optional `filter` names a script, `dedupeKey` deduplicates, `debounce` groups events, `rateLimit` and `concurrency` bound execution.

The core emits `quest.completed` with payload `{ quest, pipeline, labels }`, so a trigger can select quests with `match: { pipeline: research }` or `match: { labels.team: support }`. `quest.blocked` carries `{ quest, reason }` and `quest.restarted` carries `{ quest }`.

A filter runs with `kind: webhook`, receiving `event`, `payload`, `trigger`. Silent output or `{ ignore: true }` drops the event; `{ payload: {...} }` replaces it; another object becomes the payload; text becomes `{ text }`.

Declare custom event validation in `events/<id>.yaml` with `schema` (an object JSON Schema), optional `key` (a dotted payload path), `description`. File actions in `actions/<id>.yaml` require `run`, `with` and `outputs` object JSON Schemas; optional `requires`, `args`, `env`, `timeout`, `parallelSafe`, `permissions.network`. They use the step script protocol.

## Channels

`channels/report.yaml`:

```yaml
send: send-report.py
env: [REPORT_TOKEN]
timeout: 30s
events: [quest.completed, quest.blocked]
enabled: true
```

An empty `events` list accepts every notification kind. Project channels only receive notifications in their project scope. Additional fields are `receive`, `args`, `defaults`, `description`.

Input is `{ protocol: 1, kind: "notify", event: { kind, text, title, actions, questId, quest } }`. `quest` is null when absent; otherwise it includes `title`, `ref`, `repo`. Exit zero means delivered; nonzero exit is recorded as failure. Latest results are in `GET /api/channel-results`.

## Route scripts

A `routes:` entry with `route: <script>` lets a script choose the pipeline for a request (see [Routes](config.md#routes)). Use it when a `match` or `if` is not enough; keep long `if` expressions out of YAML.

```yaml
routes:
  - id: ticket
    match: { source: "webhook:teams" }
    route: route-ticket.py
  - else: reject
```

Input is `{ protocol: 1, kind: "route", event, eventName, eventSource, eventKey, trigger }`. `event` is the request (`source`, `text`, `channel`, `repo`, `labels`, `actor`, `mode`, `facts` and so on), `eventName` is `request.received`, `eventSource` is `ingress:<source>` and `trigger` is the route id or index. Output is one JSON object:

```json
{ "pipeline": "ticket-triage", "with": { "priority": "high" }, "facts": { "ticket.kind": "bug" }, "prompt": "Triage: printer is down" }
```

`pipeline` is required and must name an enabled pipeline; `with` and `facts` are stored on the quest (`route.with` and facts), and `prompt` replaces the request text. Silent output or `{ "ignore": true }` means no match, and evaluation continues with the next route. A nonzero exit, a timeout (10 seconds), text output, or JSON that does not fit is a failure: it counts as no match, is logged as `route script failed`, and is listed under `problems` by `arise route test`. If no later route matches, the request is rejected rather than falling through silently. An optional `filter:` script on any entry runs first with the same input and the trigger filter conventions (silent or `{ ignore: true }` drops the entry, `{ payload }` replaces the request).

```bash
arise script test route-ticket.py --kind route --input request.json
arise route test "printer is down" --source webhook:teams
```

## Guardrails

`guardrails/<id>.yaml` declares `on` points (`beforeAgent`, `afterAgent`, `beforeStep`, `afterStep`), `run`, optional `args`, `env`, `timeout`, `appliesTo.labels`, `enabled`, `description`. Attach ids through global, pipeline or agent `guardrails`.

Input includes `point`, `input`, `quest: { id }`, `step: { id }`. Output must be a JSON decision object: `{ decision: "allow" }`, `{ decision: "block", reason, needsHuman? }`, `{ decision: "modify", input }` or `{ decision: "retry", reason }`. Retry is only valid at `afterAgent`. Silent/text output is a configuration error, not implicit approval.
