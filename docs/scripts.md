# Scripts and automation

Extend arise with executable files and YAML, not dynamically loaded application code. Keep files in `~/.arise/` or a managed repository's `.arise/`. Scripts run with the daemon's privileges and are not sandboxed; review scripts and packs before running them.

Start with [a local file script](#try-a-file-script), then choose its execution surface:

- [Pipeline steps](#pipeline-steps), [shell commands](#shell-commands) or [file-declared actions](#file-declared-actions).
- [Cron](#cron), [watchers](#watchers) and [starting quests](#starting-quests-from-scripts).
- [Webhooks](#webhooks), [triggers](#triggers-and-events), [channels](#channels), [route scripts](#route-scripts) and [guardrails](#guardrails).

## Try a file script

You need a running [daemon and CLI](setup.md#start-the-daemon-and-open-the-dashboard), plus Python 3 on the daemon's `PATH`. Set the same `ARISE_HOME` and API connection settings for both. No model is needed for this script test.

Save this as `$ARISE_HOME/scripts/report.py` (`~/.arise/scripts/report.py` by default), outside the arise source checkout:

```python
import json
import sys

request = json.load(sys.stdin)
items = request.get("facts", {}).get("report.items", [])
print(json.dumps({
    "outcome": "success",
    "detail": "Report ready",
    "outputs": {"summary": f"{len(items)} findings"},
}))
```

On the CLI machine, save `input.json` in your current directory:

```json
{ "facts": { "report.items": ["First finding", "Second finding", "Third finding"] } }
```

Run:

```bash
arise script test report.py --kind step --input input.json
```

The result starts with `json:` and includes `outputs.summary: "3 findings"`. The CLI reads `input.json`; the daemon resolves and executes `report.py`. With a separate daemon host or filesystem, those paths must exist on the appropriate machine.

`script test` uses the real process runner but only parses stdout. It does not apply facts, emit returned events, start quests or validate every surface-specific response. Test the script in its intended pipeline or automation after this first check.

Add `--protocol 2` to send protocol 2 instead of 1. With `--kind step` the command then also prints how a protocol 2 step would read the output (outcome, and which of `facts`, `events`, `notify` and `repo` it returned together with the capability each needs). It stays a dry run: nothing is applied.

## Shared protocol

Arise sends one JSON object on stdin containing `protocol`, a `kind` and surface-specific fields. Kinds are `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`.

`protocol` is `1` unless the declaration asks for `2`. Only two declarations choose it: `with.protocol` on a `uses: script` step and `protocol` in a file-declared action. Every other surface (cron, webhook, notify, watch, guardrail, route) always uses `1`. Protocol 2 unifies the step envelope, outcome set and result fields; see [Protocol 2](#protocol-2). Version 1 is the default and keeps working unchanged.

The runner sets `ARISE_PROTOCOL` (the protocol in use), `ARISE_KIND`, `ARISE_HOME`, `ARISE_FEATURES=retry`. The adapter supplies the daemon's inherited environment; configured `env` entries additionally resolve secret references. Script/channel environment configuration accepts a list of names or a map of names to `${SECRET_NAME}` references, never literal secret values.

Relative files are resolved using the declaring layer's `scripts/`, then the user's `scripts/`; `scripts/name.py` can be relative to the layer root. Absolute paths are also accepted. Executable files run directly. Non-executable `.py` files use Python 3, `.sh` Bash, `.js`/`.mjs`/`.ts` Bun and `.rb` Ruby; other non-executable files use `sh`. Install the required interpreter on the daemon machine. The working directory depends on the surface: quest workdir, repository or arise home.

On exit zero:

- Empty stdout or exactly `[SILENT]`, after trimming whitespace, means silent output.
- A JSON object is structured output interpreted by the caller.
- Anything else is text.

Write diagnostics to stderr, not stdout. A JSON array, malformed JSON or JSON mixed with diagnostic text is text output, not a structured result. Stdout and stderr are each capped at 1,000,000 bytes; truncation can change how stdout is parsed.

Nonzero exit or timeout is a failure with a diagnostic tail. Exit `75` marks a transient failure where the caller supports retry. Timeouts terminate the process with SIGTERM, escalating to SIGKILL after two seconds. The shared process default is 300 seconds; channel default is 30 seconds.

For a script that expects command arguments or secrets, testing also supports:

```bash
arise script test report.py --kind step --repo /path/to/project --arg daily --env TOKEN='${REPORT_TOKEN}'
```

Replace the repository path with a managed repository and configure `REPORT_TOKEN` in the daemon's secrets first. `--arg` and `--env` are repeatable; use `--arg=-x` for an argument beginning with a dash. The single quotes preserve the secret reference instead of expanding it in your shell.

## Protocol 2

Protocol 2 makes the generic file step and the file-declared action behave the same way. Opt in with `with.protocol: 2` or `protocol: 2`; leave it out for protocol 1.

|                       | Protocol 1                                                                                                         | Protocol 2                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Step envelope         | file step: `quest`, `step`, `dir`, `facts`, `entering`, `input`; named action: `params`, `quest`, `facts`, `steps` | one envelope for both: `quest`, `step`, `dir`, `entering`, `input`, `facts`, `steps`, `params` |
| Outcomes              | file step: success, fail, revise, wait, retry; named action: success, fail, revise, wait, halt                     | success, fail, revise, wait, retry, halt for both                                              |
| Unknown outcome       | file step fails; named action throws                                                                               | the step fails and the message lists the valid outcomes                                        |
| Silent or text output | file step succeeds; named action throws                                                                            | succeeds for both; text becomes `detail`                                                       |
| Process failure       | file step maps timeout, retry and pause; named action always fails                                                 | both map timeout, retry and pause                                                              |
| Result fields         | file step applies `facts`, `events`, `notify`, `repo`; named action ignores them                                   | both apply them, a named action only for capabilities it lists in `requires`                   |

`params` is the caller's `with`: for a file step it is the whole `with` block (`run`, `args`, `env` and so on), for a named action it is the validated options. A file step keeps `input` (the step's routed input) next to `params`; `params` is the field to read for configuration.

A protocol 2 named action that returns a field without the matching capability in `requires` fails before anything is applied, and the message names the missing capability:

| Result field | `requires` entry |
| ------------ | ---------------- |
| `facts`      | `facts`          |
| `events`     | `events`         |
| `notify`     | `channels`       |
| `repo`       | `kernel`         |

`outcome: wait` from a named action also needs `kernel`, because it keeps a watch alive that reruns the script: add `every` (for example `"30s"`, default `60s`) next to `outcome`. Returning a field or `wait` without declaring `kernel` fails the step. The `kernel` entry is only accepted in protocol 2 manifests and widens what the script can do (switching the quest's repository, keeping a watch), so review it like any other permission. When `kernel` is declared, `quest` also carries the repository integration fields, as it does for a file step.

A named action is called from a `then` (cron or webhook) with the cron or webhook kind. There `facts` only update a local bag that is discarded, so returned facts do not reach any quest; `wait` and `repo` are unavailable there and raise an error. Missing required `outputs` are reported by the output schema for text, silent and JSON results alike.

Scripts can check which protocol they run under:

```python
request = json.load(sys.stdin)
if request["protocol"] == 2:
    text = request["params"]["text"]
```

See [demo.echo-v2](../examples/arise/actions/demo.echo-v2.yaml) for a named action on protocol 2.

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

This is the generic `uses: script` file-step contract, not the shell or named-action contract. Input contains `quest` (`id`, `title`, `prompt`, `ref`, `plan`, repository integration fields when available), `step: { id }`, `dir`, `facts`, `entering`, `input`. `entering` distinguishes the initial execution from a waiting poll. `input` contains the step's input when supplied. The runner also sets `ARISE_QUEST_ID` and `ARISE_STEP_ID`.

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

`outcome` defaults to `success`; allowed values are `success`, `fail`, `revise`, `wait`, `retry`, plus `halt` with `protocol: 2`. Unknown outcomes fail. `facts` merges into quest facts (`null` removes a key). `outputs` is read by downstream templates as `steps.report.outputs.summary`. Optional `repo` switches the quest's repository. Event names must satisfy the event bus's namespace/schema rules; use `custom.*` for unregistered custom events.

`wait` reruns the script at `with.every` (default `60s`) until another outcome is returned. `retry` uses infrastructure backoff. Silent/text output succeeds (text becomes detail). `with.timeout` overrides the process deadline; otherwise a positive step `timeout` supplies it, falling back to the shared default.

Native SDK actions return `ActionResult.kind`, whose outcomes also include `halt`, `timeout` and `pause`. Of these only `halt` is a valid JSON `outcome` for this generic file step, and only with `protocol: 2`; `timeout` and `pause` are never valid; process failures may be mapped internally to timeout, retry or pause. See [SDK contracts](../packages/sdk/README.md#results-and-script-protocol).

### Shell commands

For a simple command, choose `shell` instead of `run`:

```yaml
steps:
  - id: check
    uses: script
    timeout: 5m
    with:
      shell: "bun test"
```

This example needs a workspace with Bun and tests. Choose exactly one of `run` or `shell`; shell is one command line, not multiline embedded source.

Shell execution has **no JSON stdin or stdout protocol**. Exit status determines success or failure; successful detail and `outputs.summary` are `all 1 checks passed`. Printed JSON does not set facts, outcomes or structured outputs. Failure detail contains summarized logs, or a truncated log tail when no summarizer is configured.

`with.args`, `with.env`, `with.timeout` and `with.every` do not configure shell execution. Its runner has a separate 15-minute deadline; the step's engine `timeout` can impose a shorter bound. See [Time limits](recovery.md#time-limits).

### File-declared actions

Use `actions/<namespace.name>.yaml` for a reusable action with validated options. It requires `run`, `with` and `outputs` object JSON Schemas. Optional fields are `requires`, `args`, `env`, `timeout`, `parallelSafe`, `permissions.network`.

In a pipeline, its process uses kind `step`. Without `protocol` (protocol 1) it receives `{ params, quest, facts, steps }`: `params` contains the caller's `with` options. It does not receive the generic file step's `entering`, `dir` and `input` envelope. With `protocol: 2` it receives the unified envelope described in [Protocol 2](#protocol-2). A `then` caller uses its own cron/webhook kind while preserving the named-action envelope.

Return a JSON object containing optional `outcome` (default `success`), `detail` and `outputs`. Protocol 1 accepts `success`, `fail`, `revise`, `wait`, `halt`; unlike the generic file step it does not accept `retry`. Outputs are validated against the declared schema. In protocol 1, silent/text output is an error and process failures become `fail`.

Protocol 1 does not apply generic script result fields such as `facts`, `events`, `notify` or `repo`. Protocol 2 applies them when `requires` lists the matching capability (see the table in [Protocol 2](#protocol-2)). Declaring a capability or network permission does not sandbox the process: `requires` only gates which result fields arrive. See [data-report](../examples/packs/data-report/README.md) for a named action reading `params`.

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

For wall-clock schedules, omitted `timezone` uses the daemon process's local timezone, **not UTC**. Set an IANA timezone explicitly for predictable scheduling. `every` and `in` are elapsed durations; ISO one-shot timestamps are parsed as dates, so include `Z` or an offset rather than relying on the timezone field.

`then` invokes an action: for example `pipeline.start` with `pipeline`, `repo`, `prompt`; `agent` with `agent`, `prompt`, optional `model`, `skills`; or `script`. Approval and wait actions cannot run from `then`.

With `then.uses: script` and a file `run`, input has kind `cron` and includes `job: { id, key, trigger }`, `state`, `now` (ISO), `repo`. Structured output uses the generic script action's fields, plus `state` (persist for next run; null clears it) and `start` (below). These cron state/start controls are not automatically applied to other named actions. Text and `notify` can be delivered to `local`, `telegram` or configured channel ids. Local cron output is written under `$ARISE_HOME/cron/output/`.

Defaults are `enabled: true`, `concurrency: skip`, `catchUp: false`, `deliver: [local]`. `enabled: false` disables scheduling, not manual runs. Skip records overlap as skipped; parallel allows overlap. `catchUp: true` replays a missed run after downtime.

```bash
arise cron list
arise cron run daily-report
arise cron history daily-report
arise cron disable daily-report
arise cron enable daily-report
```

The enable/disable commands write user/project cron entries. Installed pack entries are read-only through individual registry controls; use `arise pack config owner/pack --disable` to disable the pack, or define a writable override for an individual entry.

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

`watch add` also accepts `--quest`, `--session`, `--here` (reads `OPENCODE_SESSION_ID`), `--deliver`, `--agent`. Bind to a quest or session, not both. CLI `--ttl` is positive minutes; configuration `expires` is a duration. Default cadence is one minute, minimum five seconds; default TTL is 120 minutes unless the template supplies another value.

Unknown parameters and missing required parameters are rejected. Standalone JSON Schema properties describe named parameters; runtime parameter handling uses strings and string defaults, not general arbitrary-type JSON Schema validation.

Watch input includes `watcher`, `params`, `state`, `now`, `instance: { id, origin, questId, sessionId, expiresAt }`. Extra environment includes `ARISE_WATCH_ID`, `ARISE_WATCHER`, optional `ARISE_QUEST_ID` and `ARISE_PARAM_<UPPERCASE_NAME>` parameter variables.

Return `state`, `events`, `notify`, `start`, optional `done: true`. Missing `state` leaves it unchanged; null clears it. `done` ends the instance. Text is delivered directly. Notifications go to the bound quest/session and explicit delivery targets; unbound watches use the template's targets. Session delivery uses the session's recorded runtime owner.

### Starting quests from scripts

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

Start entries accept optional `repo`, `pipeline`, `facts`, `labels`, `dedupeKey`; `prompt` is required. The pipeline plus dedupe key suppresses another start while the earlier quest or one of its descendants is active. Once that chain ends, a later start can reuse the key. This is not the persistent request-key replay behavior of `POST /api/requests`.

Without `pipeline` the entry goes through `routes:` as an autonomous request; use an explicit pipeline for predictable automation. Inspect run diagnostics for rejected starts rather than assuming every returned entry created a quest.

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

Admission finishes before `202`; work completes asynchronously. Use the dashboard delivery history or `GET /api/webhooks/:id/deliveries`. The authenticated `POST /api/webhooks/:id/test` bypasses signature checking, admission rate limits and delivery-id dedupe, and waits for processing. It is not a test of production ingress authentication.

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

Declare custom event validation in `events/<id>.yaml` with `schema` (an object JSON Schema), optional `key` (a dotted payload path), `description`. Reusable executable actions have their own [file-declared action contract](#file-declared-actions).

## Channels

`channels/report.yaml`:

```yaml
send: send-report.py
env: [REPORT_TOKEN]
timeout: 30s
events: [quest.completed, quest.blocked]
enabled: true
```

An empty `events` list accepts every notification kind. Project channels only receive notifications in their project scope. Additional fields are `args`, `defaults`, `description`, and the deprecated request-routing `pipeline` shorthand (use a route with `match: { channel }`; it is reported as a warning). Channel timeout defaults to `30s`. The `receive` field is deprecated and ignored; it is reported as a warning.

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

`pipeline` is required. `with` and `facts` default to `{}`; `prompt` defaults to the request text. Script facts override origin keys, then daemon `route` and `route.with` metadata take precedence.

Silence or `{ "ignore": true }` means no match. Nonzero exit, timeout (10 seconds), text or malformed JSON selection counts as a script failure: evaluation continues and diagnostics appear in `problems` in route preview or rejection responses. A valid selection of an unknown or disabled pipeline rejects immediately; it does not try later entries.

Optional `filter` runs first with the same framing and trigger filter conventions. It may drop the entry or replace the payload used for selection, but does not itself rewrite final quest text/facts/labels. Use the route script's explicit output fields for enrichment.

For `arise script test route-ticket.py --kind route --input request.json`, create `request.json` with this shape:

```json
{
  "event": { "source": "webhook:teams", "text": "printer is down", "mode": "autonomous" },
  "eventName": "request.received",
  "eventSource": "ingress:webhook:teams",
  "eventKey": null,
  "trigger": "ticket"
}
```

Then use `arise route test "printer is down" --source webhook:teams` to check real route selection. Both commands execute scripts with daemon privileges; route preview creates no quest but is not inherently side-effect-free.

## Guardrails

`guardrails/<id>.yaml` declares `on` points (`beforeAgent`, `afterAgent`, `beforeStep`, `afterStep`), `run`, optional `args`, `env`, `timeout`, `appliesTo.labels`, `enabled`, `description`. Attach ids through global, pipeline or agent `guardrails`. Unknown or invalid ids in a pipeline or agent are reported as problems when the registry loads, and a global id that cannot be found is a warning at the home level and a problem for a project. A disabled guardrail is a warning. The script path is not checked until it runs.

Input includes `point`, `input`, `quest: { id }`, `step: { id }`. Output must be a JSON decision object: `{ decision: "allow" }`, `{ decision: "block", reason, needsHuman? }`, `{ decision: "modify", input }` or `{ decision: "retry", reason }`. Retry is only valid at `afterAgent`. Silent/text output is a configuration error, not implicit approval.
