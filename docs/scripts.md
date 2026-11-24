# Scripts

You extend arise with YAML and scripts. You never write code that arise loads. A script is any executable (bash, python, a Go binary, `kubectl`...) that reads one JSON object on stdin and prints a result on stdout. The same protocol serves four surfaces:

| Surface           | Where                                                                | Runs when                                           |
| ----------------- | -------------------------------------------------------------------- | --------------------------------------------------- |
| Step              | `uses: script` in `pipelines/<id>.yaml` (`kind: script` still loads) | a quest reaches the step (and again while it waits) |
| Cron job          | `then: { uses: script }` in `cron/<id>.yaml` (`action:` still loads) | on schedule, "Run now", or a webhook `cron` action  |
| Webhook transform | `transform:` in `webhooks/<id>.yaml`                                 | a delivery passes verification and filters          |
| Channel           | `channels/<id>.yaml` (`notifiers/` still loads)                      | arise notifies about a quest or a delivery          |
| Guardrail         | `guardrails/<id>.yaml`                                               | before/after an agent or step                       |
| File action       | `actions/<ns>.<name>.yaml`                                           | a step `uses:` that id                              |
| Watch template    | `cron/<id>.yaml` with `params`/`ttlMin`/`instances`                  | on an interval, always on or started on demand      |

An ACP runtime is declared in `runtimes/<id>.yaml` (`command`, `args`, `env`, `capabilities`). Arise talks to it over stdio; it does not load TypeScript. The process inherits the daemon environment plus the variables named in `env`. Agents pick a runtime with `runtime: opencode` (default), `runtime: llm`, or the id of a file in `runtimes/`.

GitHub, code planning and Telegram are built into arise (Integrations tab, `integrations.<id>` in `config.yaml`). They are not extension points.

## Where scripts live

Relative script paths resolve against the `scripts/` folder of the layer that holds the YAML file, then against `~/.arise/scripts/`:

- a YAML under `~/.arise/` uses `~/.arise/scripts/`
- a YAML under `<project>/.arise/` uses `<project>/.arise/scripts/`, then `~/.arise/scripts/`

An absolute path is used as is. A bare name that is not found in those folders is looked up on `PATH` (`run: kubectl`). Scripts must be executable (`chmod +x`) and start with a shebang. A script without the executable bit still runs through an interpreter chosen by extension (`.py` `python3`, `.sh` `bash`, `.js` `.ts` `.mjs` `bun`, `.rb` `ruby`, anything else `sh`). Samples live in `examples/arise/scripts/`; copy them to `~/.arise/scripts/`. Matching YAML is in `examples/arise/`.

Scripts run with the daemon's privileges and environment. Only run scripts you trust.

## Protocol v1

### Input

arise writes exactly one JSON object to stdin and closes it:

```json
{ "protocol": 1, "kind": "step", "...": "fields of the surface" }
```

`kind` is `step`, `cron`, `webhook`, `notify` or `watch`. Ignore fields you do not know; new fields may appear within protocol 1.

### Environment

The script inherits the daemon environment plus:

| Variable                          | Value                                                                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARISE_PROTOCOL`                  | `1`                                                                                                                                                                        |
| `ARISE_KIND`                      | `step`, `cron`, `webhook`, `notify` or `watch`                                                                                                                             |
| `ARISE_HOME`                      | the arise home, usually `~/.arise`                                                                                                                                         |
| `ARISE_FEATURES`                  | comma list of optional protocol features this arise understands: `retry` (the `retry` outcome and exit code 75). Absent on older daemons, so a shared script can fall back |
| `ARISE_QUEST_ID`, `ARISE_STEP_ID` | steps only                                                                                                                                                                 |
| `ARISE_JOB_ID`                    | cron only                                                                                                                                                                  |
| `ARISE_HOOK_ID`                   | webhook transforms only                                                                                                                                                    |
| `ARISE_PARAM_<NAME>`              | watch instances only: every parameter, name upper-cased                                                                                                                    |
| `ARISE_WATCH_ID`, `ARISE_WATCHER` | watch instances only: the instance id and the template (cron job) id (plus `ARISE_QUEST_ID` when bound to a quest)                                                         |
| `env:` entries                    | declared in the YAML; values may reference the Keys store as `${KEY_NAME}`                                                                                                 |

`${KEY_NAME}` is replaced with the value of that key (Keys page, `~/.arise/.env`). A missing key fails the run with a clear message before the script starts, so secrets never live in YAML. Other `$VAR` text is left alone.

The working directory is the quest worktree for steps, the repository (when the job names one) or `~/.arise` for cron jobs, the repository of a project webhook or `~/.arise` for transforms, and `~/.arise` or the repository for notifiers.

### Output

arise reads stdout:

1. empty, or exactly `[SILENT]`: nothing to report.
2. parses as a JSON object: a structured result (fields depend on the surface).
3. anything else: plain text.

A non-zero exit code or a timeout is a failure; the detail is the tail of stderr (or stdout when stderr is empty). Exit code `75` (`EX_TEMPFAIL`) marks a step failure as transient (retried with backoff). Stdout and stderr are each capped at 1 MB. `timeoutSec` defaults to 300 (30 for notifiers); the script gets `SIGTERM`, then `SIGKILL` two seconds later.

## Step: `kind: script`

```yaml
id: deploy
steps:
  - id: deploy
    kind: script
    run: jenkins-deploy.sh # required
    args: ["my-service-deploy"] # templates like {{title}} and {{branch}} are rendered
    env:
      JENKINS_URL: https://jenkins.example.com
      JENKINS_TOKEN: "${JENKINS_TOKEN}"
    timeoutSec: 60
    every: 30s # how often to re-run while it returns "wait" (default 60s)
    on: { fail: { goto: deploy, maxLoops: 2 }, revise: { goto: fix }, timeout: { goto: deploy, maxLoops: 1 } }
```

stdin:

```json
{
  "protocol": 1,
  "kind": "step",
  "quest": { "id": "…", "title": "…", "prompt": "…", "branch": "arise/ab12cd34", "plan": "text or null" },
  "step": { "id": "deploy" },
  "dir": "/path/to/the/worktree",
  "facts": { "deploy.build": "…" },
  "entering": true,
  "input": { "prompt": "text from the failed step that looped here", "commit": null }
}
```

`input` is `null` unless a loop rule (`on.fail` or `on.revise` with `goto`) sent the quest back to this step; then `input.prompt` is the rendered rule prompt (by default the previous step's detail). `entering` is `true` on the first run and `false` when a waiting step is re-run.

stdout (JSON object, every field optional):

```json
{
  "outcome": "success",
  "detail": "shown on the step",
  "facts": { "deploy.build": "https://…/42/", "old.key": null },
  "events": [{ "name": "custom.deployed", "payload": { "id": 42 }, "key": "deploy-42" }],
  "notify": "message sent through the notifiers"
}
```

- `outcome`: `success` (default), `fail`, `revise`, `wait` or `retry` (`changes` is accepted as an alias of `revise`). `fail` and `revise` follow the step's `on:` loop rules, and block the quest for a human when there is none. `retry` says the failure is transient (network, rate limit, a service that is busy): arise runs the step again after a backoff without spending a fix loop, see "Transient failures and timeouts".
- `facts`: merged into the quest facts (`null` deletes a key). Facts are the state you carry between runs of a waiting step; templates read them as `{{deploy.build}}`.
- `repo`: absolute path of a git repository (works for a quest with or without a repo). The quest moves to it (registered when new) and continues in a fresh worktree of it, on the same branch name, with the agent sessions reset. Use it when the repository is only known after a planning step.
- `events`: published on the event bus. Names must start with `custom.` (free) or match an event a built-in integration declares. Rejected events are listed in the step detail. A `key` makes `(name, key)` idempotent.
- `notify`: sent as an info notification to Telegram, the log and every notifier.

Plain text means `success` with the text as the detail. Silent output means `success` with no detail.

**Waiting.** When the script returns `wait`, the step stays in the waiting state and arise registers a poll for the quest: every `every` (and whenever an event arrives) the script is run again with `entering: false` until it returns anything other than `wait`. The poll is removed when the step finishes, fails or the quest stops. A script that is re-run must be idempotent: keep what it learned in `facts`.

**Transient failures and timeouts.** A script tells arise that a failure is worth retrying by printing `{"outcome": "retry", "detail": "502 from the CI server"}` or by exiting with code `75` (`EX_TEMPFAIL`). The step is retried with exponential backoff and jitter (`retry: { max: 3, backoffSec: [30, 120, 480] }` on the step, default in `config.yaml` `recovery.retry`), the timeline shows `retry`, and after `max` retries the quest needs a human (the step is marked `fail`, `on.fail` is not used for infrastructure trouble). For a step that returns `wait`, a `retry` or exit 75 on a later poll just keeps it waiting (the poll tries again on its next tick). A non-zero exit whose output looks like a network or rate-limit error is treated the same way even without exit 75; a script that prints `{"outcome": "fail"}` made its own decision and is not retried. Keep scripts that can be retried or resumed after a daemon restart idempotent. `timeoutSec` (or `timeoutMin`) kills the script; the step then ends as a `timeout` and follows `on.timeout`. Steps may also set `idleMin`, `maxWaitMin` (stop waiting after N minutes, as a timeout) and `retry`; see `docs/recovery.md`.

`kind: shell` is unchanged (`with.run`, a command line run in the quest working directory: the worktree, or the scratch directory of a quest without a repo).

**Loop counts.** A rule with `maxLoops` counts its own loops (per step and outcome, kept in `step_state` as `loops.<fail|revise|timeout>`); a rule without it uses the quest-wide fix loop counter and `limits.maxFixLoops`.

**Loop-only steps.** A step with `when: "input.given == true"` is skipped (state `skipped`, detail "skipped: when is false") unless a loop rule sent the quest to it with an input. Use it for fix, push and re-approval steps that sit before a waiting step and only matter after a failure or feedback loop: `fix` (the `goto` target), then `push` and a feedback gate whose `when` is `steps.fix.state == 'succeeded'`. The v1 `with: { onlyOnLoop: true }` is rewritten to this form by the normalizer and `arise migrate-config`; v2 rejects it. See `docs/config.md` ("Flow control") for `when`, `map`, `pipeline.call` and `on.cancel`.

## Pipeline limits and approval gates

A pipeline may raise (or lower) the quest budget for itself instead of changing the global `limits` of `config.yaml`:

```yaml
id: long-flow
limits: { maxFixLoops: 30, maxMinutes: 20160, maxCostPerQuestUsd: 40 }
```

`maxFixLoops`, `maxMinutes` (wall clock since the quest started, waiting included) and `maxCostPerQuestUsd` override the config values for quests of that pipeline; `maxCostPerDayUsd` stays global.

An `approval` step normally waits for approve or reject. Give it `on.revise` (v1: `on.changes`) and feedback becomes a third answer: a `message` signal (`arise steer`, `POST /api/quests/:id/feedback` or `/signal`, or the dashboard steer box) while the gate waits is treated as "changes requested" and the quest loops back like any `revise` outcome.

```yaml
- id: confirm
  kind: approval
  needs: [draft]
  with: { text: "Publish {{title}}?" }
  on: { revise: { goto: draft, prompt: "Revise the draft: {{detail}}", maxLoops: 5, exhausted: too many revisions } }
```

## Cron job: `action: { kind: script }`

```yaml
id: k8s-crashloop
schedule: every 5m
action:
  kind: script
  run: k8s-crashloop.py
  args: ["--all-namespaces"]
  env: { KUBECONFIG: "${KUBECONFIG_PATH}" }
  timeoutSec: 60
  repo: my-repo # optional: cwd and extra scripts folder
deliver: [local, teams]
```

stdin:

```json
{
  "protocol": 1,
  "kind": "cron",
  "job": { "id": "k8s-crashloop", "key": "k8s-crashloop", "trigger": "scheduled" },
  "state": { "restarts": { "ns/pod/c": 3 } },
  "now": "2026-11-17T09:00:00.000Z",
  "repo": null
}
```

`trigger` is `scheduled`, `manual` or `webhook`. `state` is whatever the previous run returned (`{}` at first).

stdout: `{ "events": [...], "state": {...}, "notify": "text" }`, all optional.

- `state` replaces the stored state (`null` clears it). It lives in the daemon database (`cron_state`).
- `events` go to the event bus exactly like built-in events and are matched by the shared Trigger engine, including attempt-bound `wait.with.triggers`. Use `custom.*` names.
- `notify` is delivered to the `deliver` targets.
- Plain text output is delivered verbatim. Empty or `[SILENT]` delivers nothing and records a `silent` run. This is the no-agent mode: no LLM runs.

### Schedules

| Form                                     | Meaning                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `0 9 * * 1-5`                            | cron expression (uses the job's `timezone`)                            |
| `every 30m`, `2h`, `1d`                  | repeating interval (`s`, `m`, `h`, `d`, at least 1s)                   |
| `in 30m`                                 | one run, counted from when the job was created or its schedule changed |
| `2026-12-01T09:00:00Z`                   | one run at that time (`once <ISO>` also works)                         |
| `daily at 09:00`                         | every day                                                              |
| `weekdays at 09:00`, `weekends at 10:00` | Monday to Friday, Saturday and Sunday                                  |
| `every monday at 07:30`                  | one weekday (`mon` ... `sun`, full names work)                         |
| `hourly`                                 | every hour on the hour                                                 |

`timezone` is an IANA name, per job. `enabled: false` pauses the schedule; "Run now" (`POST /api/cron/:id/run`, `arise cron run`) always works. `concurrency: skip` records an overlapping trigger as `skipped`. Missed runs after downtime are not replayed unless `catchUp: true` (then once). History is kept in `cron_runs`.

### Other actions and delivery

```yaml
action: { kind: agent, bot: reviewer, model: anthropic/claude-sonnet-5-5, skills: [style], repo: my-repo, prompt: "Summarise the last day" }
action: { kind: pipeline, pipeline: shell-checks, repo: my-repo, prompt: "nightly {{date}}" }
```

`agent` runs one agent turn with the bot, extra skills and an optional per-job `model` pin (it overrides the bot's model for this job only). Its answer is delivered. `deliver` lists targets:

- `local`: append to `~/.arise/cron/output/<job>/<timestamp>.md` (the default)
- `telegram`: the built-in Telegram integration, when it is running
- any notifier id from `notifiers/`

Delivery failures are written in the run detail and do not fail the run.

## Watch template: `cron/<id>.yaml`

A watch template is a cron job with a `script` action that also declares `params`, `ttlMin` or `instances`. It is never run by the scheduler itself. The definition says how to run it and which parameters it takes; **instances** run it on an interval. An instance is either **background** (declared in the YAML under `instances:`, always on, never expires) or **on demand** (started with `arise watch add`, the dashboard, the `arise_watch_add` MCP tool or `POST /api/watches`, with parameters and a TTL, optionally bound to a quest or an OpenCode session).

```yaml
id: k8s-pods
description: Report pods in a namespace that are crash looping or not ready.
schedule: every 1m # default interval of instances, at least 5s
action:
  kind: script
  run: k8s-pods.py
  args: ["--namespace", "{{namespace}}"] # {{param}} placeholders are replaced
  env: { KUBECONFIG: "${KUBECONFIG_PATH}" }
  timeoutSec: 60
ttlMin: 120 # default TTL of an on-demand instance
deliver: [local] # default delivery of unbound instances
params:
  - { name: namespace, description: Namespace to inspect, required: true }
  - { name: level, default: ERROR }
instances: # always-on instances; empty means on demand only
  - { params: { namespace: prod }, every: 2m }
enabled: true
```

stdin:

```json
{
  "protocol": 1,
  "kind": "watch",
  "watcher": "k8s-pods",
  "params": { "namespace": "dev", "level": "ERROR" },
  "state": { "seen": {} },
  "now": "2026-11-18T09:00:00.000Z",
  "instance": { "id": "…", "origin": "agent", "questId": null, "sessionId": "ses_…", "expiresAt": 1795000000000 }
}
```

`origin` is `background`, `agent` or `user`. Parameters are also exported as `ARISE_PARAM_<NAME>`; required ones are enforced and defaults filled in before the script starts.

stdout is the cron shape plus `done`: `{ "events": [...], "state": {...}, "notify": "text", "done": true, "start": [...] }`, all optional.

- `start` starts quests, see "Starting quests from a script" below.

- `state` replaces the stored state of this instance (omit it to keep it, `null` clears it). Keep what you already reported there so the watcher stays quiet when nothing changed.
- `events` go to the event bus (`custom.*`), so scoped Triggers in a wait can resolve the matching attempt with `wait.resolve`.
- `notify` (or plain text output) is delivered, see below. Empty output or `[SILENT]` records a `silent` run.
- `done: true` stops the instance after this run (a deploy finished, pods healthy).
- A non-zero exit or a timeout is a failed run (`last_error` is kept). Five consecutive failures set an on-demand instance to `failed` (background instances keep retrying and only show `last_error`); a later success resets the count.

**Delivery.** An unbound instance delivers `notify` to the watcher's `deliver` (or the instance's own). A quest-bound instance (`--quest <id>`) also queues the text into the quest: a `watch` timeline event plus a `quest.steer` event, which an attempt-bound Trigger can route through `wait.resolve fail` to an explicit repair step (the built-in `code-quest` does this). A session-bound instance (`--session <id>`) sends the text as a prompt into that OpenCode session through the runtime; bound instances do not also write the local file unless `--deliver local` is given.

**Lifecycle.** On-demand instances expire after the TTL (`expired`), stop when their quest completes or is stopped (`stopped`, `quest ended`) and are deleted by `arise watch rm`. Background instances are reconciled from the YAML at startup and after every registry change (idempotent, keyed by watcher and parameters; entries removed from the YAML are dropped); `rm` only pauses them (`stopped`) and they come back as `active` after you restart them from the dashboard. Starting the same watcher with the same parameters and binding again refreshes the existing instance instead of creating a duplicate. Finished on-demand instances are purged after a week.

**Agents.** Agent steps get a short `## Watchers` section in their system prompt (when watchers exist) that lists them and the quest-bound command. An OpenCode session outside arise finds its own id in `$OPENCODE_SESSION_ID`: `arise watch add k8s-pods --param namespace=dev --here` (or `--session "$OPENCODE_SESSION_ID"`), or the `arise_watch_add` MCP tool with `session` set to that value.

`watchers:` on a pipeline step is rejected (the message points here). Use `wait.with.watch` plus scoped `triggers` on the script's events or on `quest.steer`. Wait steps use `with.triggers`; the compatibility loader converts supported legacy `until` and `failOn` selectors to triggers. Unsupported selectors and `react` rules report actionable errors; declare explicit repair steps and bounded `on.fail` routing instead.

CLI: `arise watch watchers`, `add <watcher> --param k=v [--ttl 120] [--every 1m] [--quest id | --session id | --here] [--deliver local]`, `ls [--all]`, `run <id>`, `runs <id>`, `reset <id>` (clear state, fresh baseline), `rm <id>`. Test a script without an instance: `arise script test k8s-pods.py --kind watch --input input.json`.

## Starting quests from a script

A watcher run or a cron script run can start quests by returning `start`:

```json
{
  "start": [
    {
      "pipeline": "my-flow",
      "repo": "/abs/path/to/repo",
      "prompt": "text of the task, first line becomes the title",
      "facts": { "ticket.key": "T-1" },
      "dedupeKey": "T-1"
    }
  ]
}
```

- Only `prompt` is required. Without `pipeline` the request goes to the default pipeline (the built-in `intake` orchestrator), which runs autonomously for script requests: it routes on its own and only asks when no route makes sense. Put everything the orchestrator needs to decide (ticket text, links, repository hints) in `prompt` and `facts`.
- `repo` is a repo id, name or absolute path. An absolute path of a git checkout that arise does not know yet is registered first. An unresolvable repo is reported in the run detail and starts nothing. Without `repo` the quest starts on the workspace repository (`~/.arise/workspace`, or `ARISE_WORKSPACE`), created and registered at daemon start.
- `dedupeKey` makes the request idempotent: the first start records the event `quest.start` with key `<pipeline or default>:<dedupeKey>`, and later requests with the same key are skipped silently. Without it every request starts a quest.
- Entries without `prompt` are ignored. The run detail lists each started quest.

Webhooks keep their own `pipeline` action; transforms do not start quests.

## Webhook route

```yaml
id: gitlab-mr
secret: "${GITLAB_HOOK_TOKEN}" # a key, or a bare env var name
signature: gitlab # github | gitlab | generic | none
events: [merge_request]
filter: { payload.object_attributes.action: open }
transform: gitlab-mr-transform.sh
prompt: "Review merge request {title} on {project}: {url}"
actions:
  - agent: reviewer
    model: anthropic/claude-sonnet-5-5
    repo: my-repo
deliver: [teams]
coalesce: { key: "{project}-{branch}", windowSec: 20, maxWaitSec: 120 }
rateLimitPerMin: 60
```

The route is `POST /hooks/<id>` and answers `202` once the delivery passed the quick checks; the work finishes in the background and the Webhooks page shows the result.

Order of processing:

1. **Rate limit** (`rateLimitPerMin`): `429` beyond it.
2. **Signature** (`signature`, `secret`): `401` when wrong or when the secret key is unset.
   - `github`: `X-Hub-Signature-256` equals `sha256=` + HMAC-SHA256 of the raw body.
   - `gitlab`: `X-Gitlab-Token` equals the secret.
   - `generic`: the HMAC-SHA256 hex digest of the raw body in `signatureHeader` (default `x-signature`), after `signaturePrefix` (for example `sha256=`).
   - `none` (default): no check.
     The older `verify: { kind: hmac-sha256, header, prefix }` and `verify: { provider }` forms keep working.
3. **Events** (`events`): the delivery is kept when the event header (`X-GitHub-Event`, `X-GitLab-Event`, or `eventHeader`, default `x-event-type`) or the payload's `object_kind`, `event_name` or `event_type` matches, ignoring case.
4. **Idempotency**: the delivery id header (`deliveryHeader`; defaults `X-GitHub-Delivery`, `X-Gitlab-Event-UUID`) is remembered; repeats answer `200 duplicate`.
5. **Filter** (`filter`): dot-path equality on the payload (`payload.`, `headers.` and `repo` prefixes are optional for payload paths).
6. **Coalesce** (`coalesce.key` template, `windowSec`, `maxWaitSec`): bursts with the same key are collapsed into one run on the latest payload (the payload gets a `coalesced` count). The window restarts on each delivery but never exceeds `maxWaitSec` (default ten windows). For a route with `then:` the grouping is done by the Trigger engine (`dedupeKey` = `coalesce.key`, `debounce` = `windowSec`, `maxWait` = `maxWaitSec`): the later deliveries replace the payload of one durable job and push its due time, so the burst survives a restart; a delivery arriving while that job runs opens the next group.
7. **Transform** (below).
8. **`deliverOnly`**: render `prompt` and send it to `deliver`; no actions, no agent, no LLM.
9. **Actions**, in order, each with its own `filter`:
   - `emit: <event>` with `payloadMap` and a `key` template: publish on the event bus.
   - `pipeline: <id>` (`repo`, `prompt`, `facts`): start a quest.
   - `cron: <job>`: run a cron job now.
   - `agent: <bot>` (`prompt`, `skills`, `model`, `repo`, `workdir`): one agent turn; the answer goes to `deliver`.

Templates in `prompt` use `{dot.path}`, resolved on the (transformed) payload; `{headers.x-event}` and `{repo}` work too. `{{dot.path}}` (double braces) also works. Unknown paths stay as written.

### Transform script

stdin:

```json
{
  "protocol": 1,
  "kind": "webhook",
  "webhook": { "id": "gitlab-mr" },
  "headers": { "x-gitlab-event": "…" },
  "raw": "<raw body>",
  "payload": {}
}
```

(`payload` is `null` when the body is not JSON; `raw` is always the exact body.)

stdout:

- JSON with any of `payload`, `events`, `notify`, `repo`, `ignore`: `payload` replaces the payload, `events` are emitted on the bus, `notify` is delivered to `deliver`, `repo` picks the repository, `ignore: true` drops the delivery.
- Any other JSON object: that object becomes the new payload.
- Plain text: the payload becomes `{ "text": "<output>" }`.
- Empty, `[SILENT]`, a non-zero exit or a timeout: the delivery is ignored (recorded as `ignored`, with the reason).

## Notifier

`notifiers/<id>.yaml`:

```yaml
id: teams
run: teams-notify.py
args: []
env: { TEAMS_WEBHOOK_URL: "${TEAMS_WEBHOOK_URL}" }
timeoutSec: 20
events: [needs_human, failed, quest.completed, info] # empty or missing: all kinds; the old name cleared still matches
enabled: true
```

Every enabled notifier whose `events` filter matches receives each notification, next to the built-in Telegram and log notifiers. Project notifiers (`<project>/.arise/notifiers/`) only receive events of that project's quests. stdin:

```json
{
  "protocol": 1,
  "kind": "notify",
  "event": {
    "kind": "needs_human",
    "text": "message",
    "title": null,
    "actions": ["retry", "stop"],
    "questId": "…",
    "quest": { "title": "…", "branch": "arise/ab12cd34", "ref": "arise/ab12cd34", "repo": "my-repo" }
  }
}
```

Event kinds: `needs_human`, `quest.completed` (`cleared` is accepted as an alias in filters), `failed`, `info`, `question`, `review`. The output is ignored; exit non-zero to report a failure (shown on the Notifiers page; other notifiers are unaffected). A notifier id can also be a `deliver` target of cron jobs and webhooks; then `event.kind` is `info`, `title` is the job or route id and `questId` is `cron:<id>` or `hooks:<id>`.

## Examples

All of these are in `examples/arise/scripts/` with their YAML in `examples/arise/`.

**GitLab webhook transform (bash).** Keep only merge requests and reshape the payload (`gitlab-mr-transform.sh`):

```bash
#!/usr/bin/env bash
set -euo pipefail
input=$(cat)
if [ "$(jq -r '.payload.object_kind // ""' <<<"$input")" != "merge_request" ]; then
  echo "[SILENT]"
  exit 0
fi
jq -c '.payload as $p | {
  payload: { title: $p.object_attributes.title, url: $p.object_attributes.url, branch: $p.object_attributes.source_branch, author: $p.user.username, project: $p.project.path_with_namespace },
  notify: "Merge request \($p.object_attributes.action): \($p.object_attributes.title)"
}' <<<"$input"
```

**Kubernetes crash loops (python cron).** Remember restart counts in `state`, emit an event only for new loops (`k8s-crashloop.py`):

```python
#!/usr/bin/env python3
import json, subprocess, sys

state = json.load(sys.stdin).get("state") or {}
seen = state.get("restarts", {})
pods = json.loads(subprocess.run(["kubectl", "get", "pods", "-A", "-o", "json"], capture_output=True, text=True, check=True).stdout)
restarts, events, lines = {}, [], []
for pod in pods["items"]:
    for c in pod.get("status", {}).get("containerStatuses", []):
        key = f'{pod["metadata"]["namespace"]}/{pod["metadata"]["name"]}/{c["name"]}'
        restarts[key] = c.get("restartCount", 0)
        if c.get("state", {}).get("waiting", {}).get("reason") == "CrashLoopBackOff" and restarts[key] > seen.get(key, 0):
            events.append({"name": "custom.k8s.crashloop", "payload": {"pod": pod["metadata"]["name"]}, "key": f"{key}:{restarts[key]}"})
            lines.append(f"{key} is crash looping")
json.dump({"events": events, "state": {"restarts": restarts}, **({"notify": "\n".join(lines)} if lines else {})}, sys.stdout)
```

**Jenkins deploy step that waits (bash).** First run triggers the job and returns `wait`; re-runs poll it (`jenkins-deploy.sh`, abridged):

```bash
#!/usr/bin/env bash
input=$(cat)
build=$(jq -r '.facts["deploy.build"] // ""' <<<"$input")
if [ -z "$build" ]; then
  location=$(curl -fsS -o /dev/null -D - -X POST -u "$JENKINS_USER:$JENKINS_TOKEN" "$JENKINS_URL/job/$1/build" | tr -d '\r' | awk 'tolower($1)=="location:" {print $2}')
  jq -nc --arg b "$location" '{outcome: "wait", detail: "queued", facts: {"deploy.build": $b}}'
  exit 0
fi
result=$(curl -fsS -u "$JENKINS_USER:$JENKINS_TOKEN" "${build}api/json" | jq -r '.result // ""')
case "$result" in
  SUCCESS) echo '{"outcome":"success","detail":"deployed"}' ;;
  "")      echo '{"outcome":"wait","detail":"running"}' ;;
  *)       jq -nc --arg r "$result" '{outcome: "fail", detail: $r}' ;;
esac
```

**Teams notifier (python).** Post to an incoming webhook (`teams-notify.py`):

```python
#!/usr/bin/env python3
import json, os, sys, urllib.request

event = json.load(sys.stdin)["event"]
card = {"@type": "MessageCard", "@context": "https://schema.org/extensions", "summary": event["kind"], "title": event.get("title") or event["kind"], "text": event["text"]}
req = urllib.request.Request(os.environ["TEAMS_WEBHOOK_URL"], data=json.dumps(card).encode(), headers={"Content-Type": "application/json"})
urllib.request.urlopen(req, timeout=15)
```

## Testing a script

Run it the way arise would, without a quest, job or delivery:

```sh
echo '{"state":{"restarts":{}}}' > input.json
arise script test k8s-crashloop.py --kind cron --input input.json
arise script test k8s-pods.py --kind watch --input input.json
arise script test deploy.sh --kind step --arg my-service --arg prod --env JENKINS_URL=https://jenkins.example.com
```

`--arg` and `--env KEY=VALUE` can be repeated; they map to `args` and `env` of `POST /api/scripts/test`. Write `--arg=-x` for an argument that starts with a dash.

It prints how the output is read (`json`, `text`, `silent` or `failed`). The Cron, Webhooks, Notifiers and Watchers pages also have Validate buttons (they check that the script can be found) and the Notifiers page can send a test notification. `POST /api/webhooks/:id/test` replays a payload through a route synchronously.

## Migrating from extensions

User TypeScript extensions (`~/.arise/extensions/`, `<project>/.arise/extensions/`) are no longer loaded and `arise extension` is gone. The built-ins keep working: the `extensions.<id>` and `integrations.<id>` sections of `config.yaml` are still read as `modules.<id>`. Replace

- a custom step with a `kind: script` step,
- a probe used by a cron job with a watcher (`watchers/<id>.yaml` or `defineWatcher`) and a wait step that uses `until: { event }` plus optional `watch: { uses, with }`,
- a webhook provider with `signature:` plus a `transform` script,
- a notifier with a `notifiers/<id>.yaml`.

## Durable jobs and Trigger failures

Cron, watch, trigger, event-match and retry work is stored as rows in `jobs` and claimed with a lease. Every claim gets its own random token, so two workers (or a restarted daemon) never share an owner, and a stale worker cannot complete, retry or fail a job that was reclaimed. A long handler renews its lease. A job that fails more than eight times, has a kind nobody handles, or was interrupted that often stays in `jobs` with `failed = 1` and `last_error`, and the bus gets `arise.job.failed { job, kind, dedupeKey, attempts, error }`. A recurring cron or watch job that enqueues its own next run while it executes keeps that successor.

A cron run is one durable event: `cron.<id>` is stored with the `cron_runs` row in one transaction (payload `job`, `key`, `trigger`, `runId`, `date`, `time`). The shared outbox routes it to the hidden `cron:<id>` trigger, to every `triggers/*.yaml` that listens to `cron.<id>` and to wait subscriptions; the `trigger.run` job of the hidden trigger runs the action with the cron variables and settles the `cron_runs` row (`success`, `fail`, `skipped`). A daemon killed before the event is dispatched replays it on start.

`triggers/<id>.yaml` files are compiled with the ones implied by webhooks, cron jobs and watchers. `filter:` is a script that receives `{ event, trigger, payload }` and answers `[SILENT]` or `{ "ignore": true }` to drop the event, a JSON object (or `{ "payload": {...} }`) to replace its payload, and exits non-zero to fail the run (the job is retried with backoff). It runs for every event source, including `hook.<id>`.

A webhook with `then:` (and not `deliverOnly`) is stored first and processed by jobs: the delivery becomes `hook.<id>` (payload `payload`, `headers`, `raw`, `repo`, `delivery`) and answers `202` at once. The `webhook:<id>` stage trigger carries `coalesce` (`dedupeKey`, `debounce`, `maxWait`) and `rateLimitPerMin`; it runs the `transform` once, then the parser, emits the transform's `events`, delivers its `notify`, and stores `hook.<id>.ready` with the transformed payload. Each `then:` is its own trigger on `hook.<id>.ready` with its `filter` (dot paths on the payload, `headers.` and `repo`). A transform that exits non-zero fails the stage: the delivery is recorded as `error`, the job is retried with backoff, and nothing is silently ignored; `[SILENT]` or `ignore: true` records `ignored`. Webhooks without `then:` (parser or transform only) and `deliverOnly` routes keep the inline path: they have no action to chain, their events are stored one by one, and `coalesce` for them is the in-memory window described above.

## Pack scripts

Pack scripts use the same out-of-process protocol as local scripts. They resolve relative to the defining pack and receive `ARISE_PACK_ID`, `ARISE_PACK_VERSION`, `ARISE_PACK_DIR` and JSON `ARISE_PACK_CONFIG`. They run with the user's permissions, without a sandbox. Secret values belong in the daemon's secret/environment facilities, never in the manifest or pack tree. See [Packs](packs.md).
