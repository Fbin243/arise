# Recovery

Use this guide when a quest is interrupted, blocked, paused or waiting too long. Start with `arise show <id>` and `arise doctor`, or inspect the quest's timeline and step detail in the dashboard. Fix the reported cause before rerunning work.

Arise persists step control state, retry timers, waiting bindings and agent-session ownership. The timeline records recovery actions. Execution is at least once: scripts and external effects may run again after interruption or retry. Make side effects idempotent; recovery cannot undo an email, payment or remote update that already happened.

## Restart and manual recovery

At daemon startup, interrupted running steps are reset for continuation; earlier successful steps remain complete. Recorded agent sessions can continue on their owning runtime. Scripts and other actions may execute again. Durable waits retain their bindings, cursor and child links.

`recovery.maxAutoResume` caps automatic resumes per step (default 2). Beyond that, the quest requires human intervention.

Choose one action for the symptom; these are alternatives, not a sequence to run:

- **Failed step, cause fixed:** `arise restart <id>` continues from failed work. `arise retry` is a convenience command for restart, not a separate HTTP endpoint.
- **One step needs another attempt:** `arise step retry <id> <step>` resets that step and resumes.
- **Earlier work must be redone:** `arise step goto <id> <step> --text "try a narrower approach"` resets the target and dependent steps, with optional guidance.
- **Whole pipeline must be redone:** `arise restart <id> --from-start` resets the pipeline. Review already-performed external effects before choosing this.
- **A step's work was completed elsewhere:** `arise step skip <id> <step> --reason "already done"` advances without executing it and records the reason. It does not verify the work.
- **Execution is stuck:** `arise interrupt <id>` aborts current execution. Inspect the resulting state before restarting or editing steps.
- **Work should stay on hold:** `arise pause <id>`, then `arise unpause <id>` when ready.

Step retry/skip/goto require an unfinished quest with no step currently executing; interrupt first if needed. Inspect the timeline and downstream outputs after the selected action.

Pause interrupts current work, records a manual pause and stops the quest clock. Timers, watchdog scans and daemon restarts do not automatically unpause it. A blocked quest should be retried after fixing its cause rather than manually paused.

### Edit facts

Use `arise facts <id> --set result.ready=true` to merge a correction. In a merge, `null` deletes the named key and omitted keys stay unchanged. The Dashboard Facts editor saves the full JSON object using `replace: true`. In a replacement, explicit `null` is stored as a value and removing a key from the JSON deletes it.

Fact edits do not enforce the idle/unfinished restrictions of step controls. As an operational precaution, pause or interrupt active work before changing facts it may be reading. Editing facts alone does not prove a failed step succeeded.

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

`timeout` bounds step wall time; `idle` bounds inactivity of recorded agent sessions. Zero disables the corresponding **engine** guard. A timeout aborts the agent on its recorded runtime or cancels the running script. The step follows `on.timeout` when configured, otherwise blocks for help.

Process deadlines are separate. A generic file script uses `with.timeout`, then a positive step timeout, otherwise 300 seconds. Setting step `timeout: 0s` therefore does not make its subprocess unlimited; file `with.timeout: 0s` is an immediate deadline, not “off.” Shell steps have an independent 15-minute runner deadline and do not use `with.timeout`. See [Scripts](scripts.md#pipeline-steps).

Quest `maxMinutes` is enforced during execution too; paused time does not count. Pipeline `limits.maxMinutes` overrides the global budget.

`maxWait` bounds a wait, waiting script, child call or mapped work. `remind` on approval steps requests periodic reminders; an approval does not fail merely because a reminder is due.

## Retry and quota

Infrastructure errors are classified separately from explicit action outcomes:

- Transient outages and rate limits use automatic backoff. Generic `uses: script` file steps also classify exit `75` as transient; [file-declared actions](scripts.md#file-declared-actions) have a different failure contract.
- Quota/credit/authentication exhaustion pauses work. Agent `fallbackModels` are tried before quota pause where applicable.
- Configuration and fatal errors fail the step and block the quest with evidence.
- An explicit script `outcome: fail` is the script's decision, not reclassified as an outage.

Global retry defaults are `max: 3`, `backoffSec: [30, 120, 480]`, with jitter between 80% and 120% of the selected delay. A step overrides these with `retry: { max: 2, backoff: [10s, 1m] }`. Waiting polls retain their waiting state during transient retries. Exhausting infrastructure retries blocks the quest rather than using an action repair loop.

Semaphore contention is queued with a durable short timer and does not consume retry attempts. Quota pauses use `quotaCooldownMin`; zero waits for manual intervention. `maxQuotaPauses` caps repeated pauses on a step. The pause clock excludes the pause from quest time limits.

Generic file script steps may request retry directly with `{"outcome":"retry","detail":"queue full"}`. This is not a universal result for every executable surface. See [Scripts](scripts.md).

Monetary caps depend on reported or estimated costs. Messages without usage and without a reported cost are excluded, so caps do not account for that missing usage. See [Setup](setup.md#runtime-configuration-changes).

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

`remindMin: 0` disables general reminders. For a global emergency stop use `arise stop --all`; `arise resume` clears STOP, not an individual quest pause. STOP is an execution control, not daemon shutdown.

Engine state is stored in `step_state`, with transitions in `step_transitions`. Quest display status is derived at read time; the step API also uses a persisted `quest_steps` projection. See [Architecture](architecture.md) for storage responsibilities.

## Database recovery

Follow [Setup: Upgrade and rollback](setup.md#upgrade-and-rollback) for the restore procedure, compatible application version and automatic backup retention. Before replacing any database:

- Stop the daemon process and any owner that may restart it: quit the desktop app if it owns the sidecar, or stop the terminal/service running it. Global STOP is not enough.
- Preserve the current database and its `-wal`/`-shm` files in a separate recovery location. Never delete a live WAL or overwrite the only copy.
- Confirm that you intend to lose changes made since the selected backup. Keep stale sidecars away from the restored database.

Automatic migration backups cover the database, not registries, `.env`, pack locks or workspaces. Back up the [whole home](setup.md#local-data) separately; repositories and custom worktree roots outside it need their own backups. After restoring, inspect doctor/status before re-enabling automation. There is no automatic schema downgrade or rollback command.
