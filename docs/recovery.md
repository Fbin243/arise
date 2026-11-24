# Recovery

Arise keeps quests moving when something goes wrong: a hung agent, a flaky network, an exhausted quota, a restarted daemon, a wait that never ends or a watcher that went quiet. Every mechanism is generic (core, no domain words), configured in `config.yaml` (`limits`, `recovery`) and per step in pipeline YAML, and leaves an entry on the quest timeline.

## Resume from the checkpoint

`quest_steps` already records the status of every step, so a quest never has to start over.

- **Daemon restart.** At startup a quest whose step was `running` is resumed from that step: only that step is reset to `pending`, earlier successes stay. An `agent` step with a worktree-write bot and an OpenCode session continues in the same session with a short prompt ("the daemon restarted mid-step; continue where you left off"), after a best-effort abort of the leftover turn. A read-only agent without a session re-runs with its normal prompt. `script`, `shell`, built-in kinds (verify, open PR...) and `wait` steps simply run again, so **scripts must be idempotent**. A `wait` step resumes in its waiting state and keeps the events it already saw. A quest interrupted between steps just continues. The timeline shows `resume`.
- **Cap.** Each step is resumed automatically at most `recovery.maxAutoResume` times (default 2; the counter resets when the step succeeds), then the quest goes to the penalty zone with "interrupted by daemon restart".
- **Retry / Re-arise** (`arise retry`, `POST /api/quests/:id/retry`, dashboard) now continues from the step that failed, timed out or was blocked (agent steps resume their session). `arise retry <id> --from-start` (body `{ "fromStart": true }`, dashboard "Restart from beginning") restarts the whole pipeline as before.

### Manual controls

All of them require an unfinished quest that is not running a step right now (use `interrupt` first), resolve a blocked quest, and write a timeline event.

| Control          | CLI                                         | API                                                  | Event        |
| ---------------- | ------------------------------------------- | ---------------------------------------------------- | ------------ |
| Retry a step     | `arise step retry <id> <step>`              | `POST /api/quests/:id/steps/:step/retry`             | `retry_step` |
| Skip a step      | `arise step skip <id> <step> --reason "…"`  | `POST /api/quests/:id/steps/:step/skip` `{ reason }` | `skip`       |
| Go to a step     | `arise step goto <id> <step> --text "…"`    | `POST /api/quests/:id/steps/:step/goto` `{ text? }`  | `goto`       |
| Edit facts       | `arise facts <id> --set k=json` or `--file` | `PUT /api/quests/:id/facts` `{ facts, replace? }`    | `facts_edit` |
| Interrupt a step | `arise interrupt <id>`                      | `POST /api/quests/:id/interrupt` `{ reason? }`       | `timeout`    |

Skip marks the step `success` with detail `skipped: <reason>`. Go to resets the step and everything that depends on it and hands the optional text to it as guidance. Edit facts merges (`null` deletes a key); with `replace` keys missing from the object are removed (the dashboard editor works that way). Interrupt aborts the running agent session or kills the running script and ends the step as a timeout.

## Stuck detection

| Field        | Where                                      | Meaning                                                                                                                                          |
| ------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `timeoutMin` | step; default `limits.stepTimeoutMin` (90) | wall clock the step may run; `0` disables. For `script` steps it sets the script timeout when `timeoutSec` is absent                             |
| `idleMin`    | step; default `limits.stepIdleMin` (30)    | an agent that produced no runtime activity (tool calls, text, steps) for this long; `0` disables                                                 |
| `maxMinutes` | pipeline `limits` / config                 | quest wall clock, now enforced **while a step runs** and not only between steps; time paused by gates and waits (the pause clock) does not count |

On a breach each agent session is aborted on the runtime that owns it (the runtime id is stored with the session in `agent_sessions`; a session recorded before that table existed falls back to the default OpenCode runtime), a running script gets `SIGTERM` then `SIGKILL` (the runner honours an abort signal), the step ends with status `timeout` and the quest follows `on.timeout` if the step has one, otherwise it needs a human with `<step> timed out: <reason>`. A quest-wide `maxMinutes` breach blocks with "quest time limit reached".

```yaml
- id: build
  kind: agent
  bot: implementer
  timeoutMin: 60
  idleMin: 15
  on:
    timeout: { goto: build, prompt: "You ran out of time: {{detail}}. Narrow the scope.", maxLoops: 1, exhausted: build keeps timing out }
```

`on.timeout` is a loop rule like `on.fail` (`goto`, `prompt`, `maxLoops`, `exhausted`); loops are counted in `loops.<step>.timeout`.

## Error classification, retry and quota pauses

Exceptions from agent steps and process failures of script steps (non-zero exit, `could not start`) are classified by `classifyError` in core:

| Class       | Examples (generic patterns)                                                                                  | Reaction                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `transient` | `ECONNRESET`, `ETIMEDOUT`, `fetch failed`, timeouts to the provider, HTTP 5xx, 429, `overloaded`, rate limit | automatic retry with exponential backoff and jitter, timeline event `retry`, not counted as a fix loop                    |
| `quota`     | `insufficient_quota`, credit balance, quota or tokens exhausted, usage limit, invalid API key, 401/402       | the quest pauses (reason `quota`), a notification is sent, it resumes after `recovery.quotaCooldownMin` or when you retry |
| `permanent` | context length / prompt too long, anything else                                                              | the quest is blocked with the evidence, as before                                                                         |

- **Retry policy.** `recovery.retry` in `config.yaml` is the default (`max: 3`, `backoffSec: [30, 120, 480]`, +-20% jitter); a step overrides it with `retry: { max, backoffSec }`. During the backoff the step is `pending` and the quest status is `retrying`. A retried agent step continues its session with a short "the previous attempt stopped" prompt. After `max` retries the step is marked `fail` and the quest needs a human (`gave up after N retries`); `on.fail` rules are not used because an infrastructure problem is not something a fix loop can repair. A waiting script step whose poll fails transiently stays waiting (counted in the step's retry count), it is not restarted. Waiting for a `limits.semaphores` slot (agent, model or runtime) is not a failure: the step becomes `retry_wait` with a one second durable timer (`quest.timer`) and a `retry` pause marked `queued`, the retry count is untouched, and no `retry` or `resumed` timeline event is written, so a long queue never reaches `gave up after N retries`. A mapped step that cannot start any element behaves the same; elements already running keep their holds.
- **Quota pause.** Display status `paused`, lane waiting; the pause clock stops the quest time limit. `recovery.quotaCooldownMin: 0` means "until you resume it". After `recovery.maxQuotaPauses` (6) pauses of the same step the quest is blocked instead. The watchdog reminds you about pauses nobody resumed.
- **Fallback models.** A bot may list `fallbackModels: [provider/model, ...]`. On a quota-class error the next model is tried (same session, timeline `fallback`) before the quest pauses.
- **Scripts** can say it themselves: print `{"outcome": "retry", "detail": "queue full"}` or exit with `75` (`EX_TEMPFAIL`). That is always treated as transient, whatever the text says. A script that reports `{"outcome": "fail"}` has made its own decision and is not reclassified. See `docs/scripts.md`.

## Waits and approvals

- `maxWaitMin` on a `wait` step or a waiting `script` step: when the step has been waiting that long it ends as a `timeout` (`waited longer than N min`) and follows `on.timeout` or blocks. Typical use: `on.timeout: { goto: notify-stuck }`.
- `maxWaitMin` also bounds a `pipeline.call` step and a `map` step. Their waiting state is durable: the child quests are linked in `quest_links` and recorded with the step, so after a daemon restart the caller adopts the children that are still running instead of starting new ones, and a finished child wakes the caller through a durable `quest.child_done` job. When the step fails, times out or is redone, or the caller is stopped, its active children are stopped (`quest.stop` jobs). `on.cancel` compensation steps run from a `quest.cancelled` job after the children stopped, and each runs once per cancellation. See `docs/config.md` ("Flow control").
- `remindMin` on an `approval` step: the watchdog posts a reminder every N minutes while it waits. An approval never fails on a timer.

## Watchers

Every watcher instance records its last successful run (`success`, `silent` or `done`). The watchdog marks an instance unhealthy when it is `failed`, or when it is active and has gone `recovery.watcherStaleFactor` (3) times its interval (at least a minute) without a success (`failing` with errors, `stale` without any run). The transition emits `arise.watcher.unhealthy` (payload `watch`, `watcher`, `state`, `detail`, `lastOkAt`) and one notification; when the instance is healthy again `arise.watcher.recovered` and one notification. Background instances that keep failing back off (the interval doubles from the third failure, up to 16x) and a background instance that ended up `failed` is restarted automatically after its backoff. The dashboard Cron tab shows a health mark (red failing or failed, amber stale or recent failures). Instances whose template is disabled are ignored.

## Watchdog and doctor

The daemon runs a watchdog every `recovery.watchdogMin` minutes (default 5). It

- flags steps that show `running` with nothing executing them, or well past their timeout (`arise.quest.stuck`, notification, `watchdog` timeline event),
- reminds you about quests needing a human, quests paused on quota and approvals with `remindMin`, every `recovery.remindMin` minutes (default 60, `0` disables; event `arise.quest.reminder`),
- advances waiting steps whose `maxWaitMin` passed,
- evaluates watcher health (above) and the doctor (below), notifying once when a check starts to fail and once when it recovers (`arise.doctor.failed`).

`arise doctor` (exit code 1 on `fail`) and `GET /api/health/doctor` return `{ status, at, checks: [{ id, label, status, detail }] }`, each status `ok`, `warn` or `fail`: `daemon`, `database` (integrity check), `disk` (free space, warn under 5 GB, fail under 1 GB), `runtime` (every registered runtime that can be probed is reachable; OpenCode by default), `stuck`, `waiting` (blocked, paused or approval reminders due), `watchers`, `registry` (problems) and `stop` (the STOP file). The dashboard header shows the system state with the worst check and opens the same list. `POST /api/health/doctor/scan` runs the watchdog now.

## Config reference

```yaml
limits:
  stepTimeoutMin: 90 # default step timeoutMin, 0 = none
  stepIdleMin: 30 # default step idleMin for agents, 0 = off
recovery:
  maxAutoResume: 2
  retry: { max: 3, backoffSec: [30, 120, 480] }
  quotaCooldownMin: 30 # 0 = wait for the user
  maxQuotaPauses: 6
  remindMin: 60 # 0 = no reminders
  watcherStaleFactor: 3
  watchdogMin: 5
```

Step fields: `timeoutMin`, `idleMin`, `maxWaitMin`, `remindMin`, `retry: { max, backoffSec }`, `on.timeout`. Bot field: `fallbackModels`.

Step transitions are explicit (see "Step state machine" in `docs/architecture.md`): a transient error moves the step `running` to `retry_wait` and the cooldown tick `retry_wait` to `ready`; a quota error moves it to `paused` and a retry or `resume` moves it back to `ready`; a restart that finds a step `running` records `interrupted` and the continue plan resets it. Every change is a row in `step_transitions` (the API exposes the `quest_steps.status` read model; `step_transitions` is the audit log and has no HTTP route). Errors are typed (`transient`, `contended`, `quota`, `needs_input`, `config`, `fatal`); `config` and `fatal` fail the step and block the quest with `error: <message>`.

Engine state is kept in the `step_state` table, one row per step plus a quest row (`@quest`) for the pause (`{ reason: retry|quota|manual, step, detail, until, at }`), the status hint, the rerun flag and reminder marks. A step row holds its `state`, the retry count (`attempts`), `resume` and `quota` counters, loop counts per outcome, `waiting_since`, the handled event ids and the named agent sessions. None of it appears in the quest facts; the quest detail shows the pause, the per-step `retries`, `resumes` and `loops`.

## Manual pause

`arise pause <id>` (dashboard **Pause**, `POST /api/quests/:id/pause`) aborts the running step, records a `manual` pause and stops the quest clock, so the paused time never counts toward `maxMinutes`. Nothing restarts it, not the cooldown tick, the watchdog or a daemon restart. `arise unpause <id>` resumes from the interrupted step.
