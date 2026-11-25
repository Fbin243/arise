# Recovery

Arise persists step control state, retry timers, waiting bindings and agent-session ownership. The timeline records recovery actions. Scripts should be idempotent: an interrupted execution can run again.

## Restart and manual recovery

At daemon startup, interrupted running steps are reset for continuation; earlier successful steps remain complete. Recorded agent sessions can continue on their owning runtime. Scripts and other actions may execute again. Durable waits retain their bindings, cursor and child links.

`recovery.maxAutoResume` caps automatic resumes per step (default 2). Beyond that, the quest requires human intervention.

```bash
arise restart <id>
arise restart <id> --from-start
arise step retry <id> <step>
arise step skip <id> <step> --reason "already done"
arise step goto <id> <step> --text "try a narrower approach"
arise facts <id> --set result.ready=true
arise interrupt <id>
```

Restart normally continues from the failed step; `--from-start` resets the pipeline. `arise retry` is a convenience command for restart, not a separate HTTP endpoint.

Step retry/skip/goto and fact edits require an unfinished quest with no step currently executing; interrupt first if needed. Skip records successful completion with a reason. Goto resets the target and dependent steps and supplies optional guidance. Facts merge by default; null deletes a key. The HTTP facts endpoint also supports `replace: true`.

Manual pause is separate:

```bash
arise pause <id>
arise unpause <id>
```

Pause interrupts current work, records a manual pause and stops the quest clock. Timers, watchdog scans and daemon restarts do not automatically unpause it.

## Time limits

Global `limits.stepTimeoutMin` (default 90) and `limits.stepIdleMin` (30) are numeric minutes. Pipeline step overrides are durations:

```yaml
steps:
  - id: build
    uses: agent
    with: { agent: implementer, prompt: "{{ quest.prompt }}" }
    timeout: 60m
    idle: 15m
    on:
      timeout:
        goto: build
        prompt: "Narrow the scope: {{ detail }}"
        maxLoops: 1
        exhausted: build keeps timing out
```

`timeout` bounds wall time; `idle` bounds agent inactivity. Zero-valued timing limits disable the corresponding guard. A timeout aborts the agent on its recorded runtime or terminates the script. The step follows `on.timeout` when configured, otherwise blocks for help.

Quest `maxMinutes` is enforced during execution too; paused time does not count. Pipeline `limits.maxMinutes` overrides the global budget.

`maxWait` bounds a wait, waiting script, child call or mapped work. `remind` on approval steps requests periodic reminders; an approval does not fail merely because a reminder is due.

## Retry and quota

Infrastructure errors are classified separately from explicit action outcomes:

- Transient outages, rate limits and script exit `75` use automatic backoff.
- Quota/credit/authentication exhaustion pauses work. Agent `fallbackModels` are tried before quota pause where applicable.
- Configuration and fatal errors fail the step and block the quest with evidence.
- An explicit script `outcome: fail` is the script's decision, not reclassified as an outage.

Global retry defaults are `max: 3`, `backoffSec: [30, 120, 480]`, with jitter. A step overrides these with `retry: { max: 2, backoff: [10s, 1m] }`. Waiting polls retain their waiting state during transient retries. Exhausting infrastructure retries blocks the quest rather than using an action repair loop.

Semaphore contention is queued with a durable short timer and does not consume retry attempts. Quota pauses use `quotaCooldownMin`; zero waits for manual intervention. `maxQuotaPauses` caps repeated pauses on a step. The pause clock excludes the pause from quest time limits.

Scripts may request retry directly with `{"outcome":"retry","detail":"queue full"}`. See [Scripts](scripts.md).

## Durable children and waits

`pipeline.call` and mapped child work persist links in `quest_links`. After restart the parent adopts active children rather than starting replacements. Child completion schedules a durable wake-up. Redo, failure, timeout or stop cancels active children; `on.cancel` compensation runs once per cancellation after children stop.

Wait trigger bindings belong to one waiting attempt. Duplicate events or stale jobs cannot finish a later attempt. Finishing, resetting or stopping the wait removes its bindings and quest-scoped watches.

## Watchdog and health

Every `recovery.watchdogMin` minutes (default 5), the watchdog checks stuck execution, overdue waits, human/quota reminders, watcher health and doctor results.

Watchers record their last successful/silent/done run. A failed instance or one missing successful runs for `watcherStaleFactor` intervals (at least a minute) becomes unhealthy. Events are `arise.watcher.unhealthy` and `arise.watcher.recovered`. Failing background instances back off and can restart automatically; disabled templates are ignored.

`arise doctor` and `GET /api/health/doctor` report `{ status, at, checks }`. Each check has `id`, `label`, `status`, `detail`; statuses are `ok`, `warn`, `fail`. Checks cover daemon, database integrity, disk, runtime reachability (`warn` instead of `fail` when opencode is not installed), stuck/waiting quests, watchers, registry problems and STOP. The command exits with code 1 on failure. `POST /api/health/doctor/scan` runs a watchdog scan immediately.

## Defaults

```yaml
limits:
  stepTimeoutMin: 90
  stepIdleMin: 30
recovery:
  maxAutoResume: 2
  retry: { max: 3, backoffSec: [30, 120, 480] }
  quotaCooldownMin: 30
  maxQuotaPauses: 6
  remindMin: 60
  watcherStaleFactor: 3
  watchdogMin: 5
```

`remindMin: 0` disables general reminders. For a global emergency stop use `arise stop --all`; `arise resume` clears STOP, not an individual quest pause.

Engine state is stored in `step_state`, with transitions in `step_transitions`. Quest display status is derived at read time. The step API still uses a temporary `quest_steps` projection; see [Architecture](architecture.md). Database upgrade backups and rollback are described in [Setup](setup.md).
