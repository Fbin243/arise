# Arise — plan v4 (generic core, built-ins, script protocol)

Status: implemented on `feat/generic-platform`. Supersedes plan v3 (generic core with user-loadable TypeScript extensions) and plan v2 (registries plus a GitHub-shaped core), both in git history.

Arise is a generic, project-agnostic orchestrator over the OpenCode coding agent. The core runs DAG pipelines, keeps quests, an event bus, cron jobs, webhooks and notifiers. Everything domain specific that ships with arise (GitHub, plan and verify, the code-quest bots, Telegram) is a built-in integration in `packages/builtins`, registered statically. Users never write code that arise loads: they write YAML and executable scripts in any language that speak one stdin/stdout JSON protocol (`docs/scripts.md`), in the spirit of Hermes agent.

## Goals

1. Pipelines are data: ordered or parallel steps in YAML, editable from the dashboard.
2. Every step binds its own agent, skills, tools and MCP servers.
3. The core contains no domain vocabulary. `scripts/rules.ts` fails the build if domain words (pull request, vcs, github, merge policy, the default bot names, telegram) appear in `packages/core/src`.
4. Built-in domain behaviour (GitHub, code-quest, Telegram) lives in `packages/builtins`, behind the internal `@arise/sdk` boundary and validated at startup; user behaviour is scripts plus YAML.
5. Waiting is event based: steps wait for events, optionally with a per-quest temporary poll. Cron jobs and webhooks are the two ways the outside world starts work or produces events; scripts can do both.
6. Anything user-defined lives in `~/.arise/` or a project's `.arise/`, never in this repo.

## Non-goals

- No hosted service; everything runs on loopback.
- No sandboxing of scripts: they run with the daemon's privileges, as trusted code.
- No user-loadable TypeScript: `~/.arise/extensions/` and `<project>/.arise/extensions/` are not discovered any more.
- Sub-pipelines (`kind: pipeline`) are still rejected with a clear message.

## Vocabulary

| Term             | Meaning                                                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Quest            | one unit of work run through a pipeline                                                                                                |
| Pipeline         | named DAG of steps                                                                                                                     |
| Step             | one node. Core kinds: `agent`, `shell`, `script`, `approval`, `wait`, `notify`. Built-ins add namespaced kinds (`github.merge`)        |
| Bot              | an agent definition: role, model, prompt, access, defaults                                                                             |
| Skill, Tool, MCP | as before: SKILL.md folder, callable command, configured MCP server                                                                    |
| Event            | named, validated payload stored in the `events` table; the only way a waiting step learns about the outside world                      |
| Facts            | per-quest key/value store (`quest_facts`) that built-ins and script steps write to and templates read from                             |
| Cron job         | scheduled or manual run of a pipeline, an agent, or a script (time-based work)                                                         |
| Watcher          | `watchers/<id>.yaml` or `defineWatcher`: periodic script/plugin that emits events; instances run in the background or bound to a quest |
| Trigger          | `triggers/<id>.yaml` or implied `then:` on webhook/cron/watcher: when an event matches, run one action                                 |
| Webhook          | inbound route `POST /hooks/<id>` with signature, parser, and `then:` (via the Trigger engine)                                          |
| Notifier         | `notifiers/<id>.yaml`: a script that receives quest and delivery notifications next to the built-in Telegram notifier                  |
| Script           | any executable speaking the script protocol; used by steps, cron jobs, webhook transforms and notifiers                                |
| Integration      | a built-in feature (`github`, `code`, `telegram`): enable, disable, configure. Not user-extensible                                     |

The v2 per-step `watchers:` key is still rejected; the message points at quest-bound watches (`arise watch add --quest`) and `wait.until` / `wait.watch`. Watchers are standalone script or builtin monitors, not a pipeline step key.

## Architecture

```
packages/sdk          @arise/sdk: internal contract: ports (incl. ScriptPort), host and step contexts, script protocol constants, signature checks
packages/core         DAG engine, quests, store + migrations, event bus, cron service, script protocol, webhook helpers, registries, built-in validation
packages/adapters     opencode runtime, scratch directories, log channel, shell runner, script runner (Bun.spawn)
packages/builtins     github, code and telegram integrations plus their bots, pipelines and webhook (assets/)
packages/server       boot/ (composition root, daemon), app/ (QuestService facade over QuestCommands, QuestQueries, ConfigRuntime, AutomationService, RecoveryService), http/ (Hono routes, `AppType`, SSE), infra/ (tunnel, log file, watchdog, CDC)
packages/client       @arise/client: `hc<AppType>()` client, SSE subscriber; the only package that knows `AppType` besides the server
packages/dashboard    console UI
packages/cli          thin HTTP client
packages/mcp          MCP server
defaults/             generic tools, skills, MCP definitions
examples/arise        sample YAML, examples/scripts sample scripts
```

Layering (enforced by `scripts/rules.ts`): `sdk` imports nothing from arise; `core` imports only `sdk` (core re-exports the sdk so consumers import one place); `adapters` import `core`/`sdk`; `builtins` import only `sdk` and `@arise/client`; `server` imports `core`, `adapters`, `builtins`, `sdk`; `@arise/client` imports only the `AppType` type of the server (`@arise/server/api`); `cli`, `mcp`, `dashboard` and the Telegram builtin talk to the daemon over HTTP only, through `@arise/client`. Core keeps no domain words, no vcs/verify/plan code, no config sections for them, and never spawns processes: it talks to scripts through `ScriptPort`. Core and the SDK do not mention git at all (`scripts/rules.ts` and the ratchet metrics `git-symbols-core` and `git-symbols-sdk` fail on `git`, `commit`, `rebase`, `worktree`, `branch` or `push`); everything git lives in `packages/builtins/src/git/`.

### Ports

`@arise/sdk` defines `RuntimePort` (agents), `ShellPort` (run commands), `ScriptPort` (`run({ path, args, cwd, env, input, timeoutSec }) -> { exitCode, stdout, stderr, timedOut, truncated }`), plus transcript and accounts ports. There is no workspace or notifier port: notifications go through Channels, and git sits behind the internal `RepoPort` (below). The adapters package implements `ScriptPort` with `Bun.spawn` (stdin piped, stdout capped at 1 MB, `SIGTERM` then `SIGKILL` on timeout, interpreter chosen by extension for non-executable files).

### Script protocol

One runner for every surface (`packages/core/src/script/protocol.ts`, full spec in `docs/scripts.md`). arise writes `{ "protocol": 1, "kind": "step|cron|webhook|notify", ...surface fields }` to stdin and sets `ARISE_PROTOCOL`, `ARISE_KIND`, `ARISE_HOME` plus the YAML `env:` (values may reference Keys as `${KEY}`). Stdout that is empty or exactly `[SILENT]` means nothing; a JSON object is a structured result; anything else is plain text. A non-zero exit or a timeout is a failure whose detail is the stderr tail. Relative script paths resolve against `<layer>/scripts/` of the YAML's layer, then `~/.arise/scripts/`.

Surfaces: watch template `cron/<id>.yaml` (kind `watch` for its instances), step `kind: script` (outcomes `success|fail|revise|wait`, `changes` is read as `revise`, facts, events, notify; `wait` registers a quest poll that re-runs the script), cron `action: { kind: script }` (state persisted in `cron_state.state`, events on the bus, text or `notify` delivered), webhook `transform:` (payload replacement, events, ignore) and notifiers (`notifiers/<id>.yaml`).

### Step state machine

Every step has one persisted state in `step_state.state`: `pending`, `ready`, `running`, `succeeded`, `failed`, `retry_wait`, `paused`, `waiting`, `needs_human`, `skipped` or `cancelled`. `packages/core/src/fsm/transition.ts` is the only place that decides what happens next: `transition(state, event, ctx)` is a pure function that returns the next state and a list of effects (data, not calls). `fsm/apply.ts` (`StepMachine`, reachable as `life.machine`) is the imperative shell: in one transaction it writes the state, appends a row to `step_transitions` (`quest_id, step_id, from, to, event, at`) and runs the synchronous effects (legacy `quest_steps` projection, counters, pause, timeline event, rerun flag); the asynchronous ones (drop poll, notify, block the quest, follow a loop rule) are handed back and run by `engine/settle.ts`. Only the fsm (and the repositories under `store/`) may write step control state; `scripts/rules.ts` enforces it. An event the state does not take throws `InvalidTransition`.

Events: `ready`, `start`, `outcome` (`success|fail|revise|wait|halt`), `failure` (a typed `StepError`: `transient`, `contended` (waiting for a semaphore: short timer, no retry count), `quota`, `needs_input`, `config`, `fatal`), `timeout`, `suspend` (manual pause hit a running or waiting step), `timer` (retry backoff elapsed), `resume` (pause ended), `decided` (a `decide` or `message` signal answered a waiting or blocked step with `success`, `revise` or `rerun`), `reset`, `release`, `skip`, `assume`, `interrupted` (daemon restart found the step running) and `cancel`. `fsm/quest.ts` derives the quest state (`queued|running|waiting|paused|blocked|done|stopped`) from the step states plus the quest flags. `quest_steps.status` stays as the read model for the API (`pending|running|success|fail|changes|wait|halted|timeout`, `quest_steps.detail` keeps `skipped: <reason>` for display only); control flow reads only the state. The `approval` action parks in `needs_human` until `decide`; display status stays `wait`.

`recovery/classify.ts` turns an exception into a `StepError`; `ConfigError` (missing agent, branch or pipeline) is `config`, text that looks like an outage is `transient`, a quota or credit message is `quota`, anything else is `fatal`. A `config` or `fatal` error fails the step (`failure:config|fatal`) and blocks the quest with `error: <message>`.

Signals are four commands (`packages/sdk/src/signals.ts`): `decide { choice, note? }`, `message { text }`, `resume` and `stop { reason? }`. Actions receive only `decide` and `message`; `stop` and `resume` are quest-level and handled by the server. The v1 names map onto them in `packages/core/src/signals.ts`: `approve` is `decide approve`, `accept` is `decide accept`, `answer` is `decide answer` with the text as `note`, `feedback`, `steer` and `reply` are `message`, `reject` is `stop` with the reason `rejected by human`. `POST /api/quests/:id/signal` takes any of the four.

### Pipeline model

A pipeline is a DAG (optional `limits` override the quest budget, an `approval` step with `on.revise` accepts feedback); independent steps run in parallel (only one agent with `permissions.workspace: write` at a time). The engine knows `StepKind { parallelSafe, run, signal? }` and the outcomes `success | fail | revise | wait | halt`. Loops (`on.fail`, `on.revise` with `goto`; `on.changes` is the v1 spelling of `on.revise` and is normalised on load) stay bounded by `maxLoops` and `limits.maxFixLoops`. A quest completes when every step succeeded (`quests.completed`, no merge concept); display status is derived at read time from generic step statuses plus an optional status hint a built-in stores as a fact (`hint: { status, lane }`). Lanes: `needs_you`, `working`, `waiting`, `ready`, `cleared`.

```yaml
steps:
  - id: ci
    uses: wait
    needs: [pr]
    with:
      triggers:
        - when: github.ci.finished
          match: { repo: "{{pr.repo}}", pr: "{{pr.number}}", state: success }
          then: { uses: wait.resolve, with: { outcome: success } }
        - when: github.ci.finished
          match: { repo: "{{pr.repo}}", pr: "{{pr.number}}", state: failure }
          then: { uses: wait.resolve, with: { outcome: fail } }
      watch: { every: 60s, uses: github.pr-status, with: { pr: "{{pr.number}}" } }
    on: { fail: { goto: fix, prompt: "Repair {{detail}}" } }
```

`wait` uses the shared Trigger engine, not a private event matcher. Inline declarations are rendered once and bound to a durable waiting-attempt token and event cursor, atomically with the waiting state. `wait.resolve` is an existing-category core Action available only to that bound Trigger; it stores the event outputs and applies the FSM transactionally. Same-batch failure takes priority over success. Duplicate jobs and stale attempt tokens cannot complete a later wait. Restart retains bindings/cursors; completion, failure, stop or loop removes bindings and quest-scoped Watchers. An optional `watch` uses durable watch jobs. V1 `until` and `failOn` migrate to scoped Triggers; reactions require explicit repair steps and bounded `on.fail` routing when automated conversion cannot preserve their semantics. See `docs/config.md`.

### Event bus

`events(id, name, key, payload, source, created_at)` plus a unique `(name, key)` index for idempotency, with change-data-capture rows. `emit(name, payload, key)` validates the payload against the declaring integration's schema (`quest.*` and `custom.*` are free; script events use `custom.*`). Emitting wakes every waiting quest, which re-evaluates its `wait` step.

### Cron

`cron/<id>.yaml`: `schedule`, `timezone`, `enabled`, `concurrency: skip|parallel`, `catchUp`, `deliver` and an action: `pipeline` (pipeline, repo, prompt, facts), `agent` (bot, prompt, skills, model pin, workdir) or `script` (run, args, env, timeoutSec). Schedule forms: cron expression, `every 30m|2h|1d`, `in 30m` (one run counted from creation or last edit of the schedule), ISO timestamp (one run) and `daily at 09:00`, `weekdays at 09:00`, `weekends at 09:00`, `every monday at 09:00`, `hourly`. `enabled` toggles scheduled running only; "run now" always works. State lives in `cron_state` (next run, script state), history in `cron_runs` (`trigger: scheduled|manual|webhook|quest`, `status: running|success|fail|skipped`). An overlapping trigger under `concurrency: skip` is `skipped`; missed runs are replayed once only with `catchUp`. `deliver` targets: `local` (`~/.arise/cron/output/<job>/<ts>.md`), `telegram` and notifier ids. Temporary quest jobs (`quest:<quest>:<step>`) poll waiting steps (a built-in probe, or a re-run of a waiting script step) and have no toggle.

### Watch templates and instances

A watcher or cron script may also return `start: [{ pipeline, repo, prompt, facts, dedupeKey }]`; the server starts those quests (registering a known-path git checkout first) and skips a `dedupeKey` it has already started (event `quest.start`).

`cron/<id>.yaml` with a script `action` plus `params: [{ name, description, required, default }]`, `ttlMin` and `instances: [{ params, every? }]` (the cadence is `schedule: every <duration>`, min 5s; legacy `watchers/<id>.yaml` is still read and converted). A job with any of these is a template that the cron scheduler never runs itself. The definition is only a recipe; work is done by **instances** in `watch_instances` (history in `cron_runs` under `watch:<instanceId>`): `origin` `background` (reconciled from `instances` at startup and after each registry change, keyed by watcher plus parameters, never expire, `rm` pauses them), `agent` or `user` (on demand: parameters, TTL, optional `quest_id` or `session_id`). `WatchService` (core) ticks every 5 s, runs due active instances one at a time each, expires them at the TTL, stops quest-bound ones when the quest completes or stops, honours `done: true` from the script and marks an on-demand instance `failed` after five consecutive failed runs (background instances keep retrying and keep `last_error`). The server executes the script through the shared protocol (`kind: watch`), emits `custom.*` events on the bus and routes `notify`: the `deliver` targets (unbound only by default), a `watch` timeline event plus `quest.steer` for a quest-bound instance (the existing nudge path: `react` on `quest.steer`), and a prompt sent through `RuntimePort.send` into the bound OpenCode session for a session-bound one (an OpenCode session using skills registers `arise watch add --here` and the events come back into that same session). Agents hear about watchers through a generated `## Watchers` system section and the `arise_watch_*` MCP tools. Details and the CLI are in `docs/scripts.md`; the HTTP routes are `/api/watchers` (startable templates) and `/api/watches`.

### Webhooks

`webhooks/<id>.yaml`: `secret` (`${KEY}` or env name), `signature: github|gitlab|generic|none` (+ `signatureHeader`, `signaturePrefix`; the legacy `verify` and provider forms remain), `events` filter, `deliveryHeader` (dedupe, with GitHub and GitLab defaults), `filter` on dot paths, `transform` script, `prompt` template (`{dot.path}`), `actions` (`emit`, `pipeline`, `cron`, `agent`), `deliver`, `deliverOnly` (render the prompt and send it, no LLM), `coalesce { key, windowSec, maxWaitSec }`, `rateLimitPerMin`. Processing order: rate limit, signature, parse, events, dedupe, filter (all before the response), then `202 accepted` and background work: coalesce, transform, parser provider, deliverOnly or actions. Deliveries are recorded in `webhook_deliveries` and updated when the background work ends. The built-in GitHub integration provides `github.hooks` (verification and mapping of `pull_request`, `pull_request_review`, `check_suite`, `check_run`, `deployment_status` to `github.ci.finished`, `github.review.changes`, `github.pr.conflict`, `github.pr.merged`, `github.deployment.failed`).

### Notifiers

`notifiers/<id>.yaml` (`run`, `args`, `env`, `timeoutSec`, `events` kind filter, `enabled`) are scripts fed `{ kind: "notify", event: { kind, text, title, actions, questId, quest } }` on every notification, fanned out next to the log and Telegram notifiers (`createScriptNotifier`). Project notifiers only see their project's quests. Results are kept in memory for the dashboard.

### Built-in integrations

### Quests without a repository

A quest may have no repo. The working directory follows a fixed rule (`core/workdir.ts`, a pure function; the I/O is done by the server): with a repo, a git worktree on `arise/<id>`; without a repo but with an `agent` step, a plain directory `~/.arise/workspaces/<quest-id>/` that is removed when the quest ends or is stopped unless `workspace.keep: true`; with neither, no directory. A start request without a repo gets one only when its pipeline uses an action that `requires: [repo]` (`code.*`, `github.*`, `repo.*`); otherwise it runs without one. Core talks to git only through an internal `RepoPort` wired by the server to `packages/builtins/src/git/` (not an extension point and not visible to packs): `open`, `save`, `update`, `publish`, `diff`, `ahead`, `headSha`, `release`, `workdirs`, `dirty`, plus agent links. The `repo` capability is a null object for a quest without a repo: `save` and `diff` are no-ops (`diff` is empty), everything else fails with `this quest has no repository`. The actions `repo.commit`, `repo.push` and `repo.rebase` (`requires: [repo]`) fail clearly on a quest without a repo. The agent link `repo.autoCommit` commits after every run of an agent whose `permissions.workspace` is `write` on a quest with a repo (the `checkpoint` message of the step, of a loop rule or of a `react` rule; default `quest: <step>`); the link `repo.readGuard` rolls back and fails a read-only agent that edited files. `{{repo.diff}}` replaces `{{diff}}`.

### Labels

A quest has key/value labels (table `quest_labels`; `labels` in the start request, `pipeline.start`, a watch or cron start entry, `arise quest --label k=v`). A quest with a repo is labelled `repo: <name>`. `limits.byLabel.<key>.<value>` takes `maxConcurrent` (shared across every dispatcher) and `maxCostPerDayUsd`, for example `limits.byLabel.repo.my-repo.maxConcurrent: 1` or `limits.byLabel.team.support.maxCostPerDayUsd: 5`. There is no project or tenant concept.

### Events

The timeline kinds are `quest.blocked` (was `penalty_zone`), `quest.restarted` (was `re_arise`) and `quest.completed` (was `cleared`); the migration rewrites stored events. Game-themed wording ("Penalty zone", "Quest cleared") stays only in the dashboard, the CLI and Telegram. The notification kind for a finished quest is `quest.completed`; notifier `events:` filters accept the old `cleared` as an alias.

Registered statically from `packages/builtins` (`builtinModules()`). There is no Integration extension point and no discovery of `~/.arise/extensions`. Each builtin module exports `defineAction` / `defineWebhookParser` (and later watcher, channel, runtime, guardrail) contributions plus an asset directory. Module config lives under `modules.<id>` in `config.yaml` (the older `integrations.<id>` and `extensions.<id>` are still read with a deprecation warning; `arise migrate-config` rewrites them) so a module can be disabled without being an extension. The default pipeline is `config.yaml` `pipeline:`, not a field on a builtin. An invalid module is disabled with a problem list; pipelines using it are rejected with a message naming it and its state. `ModuleHost` (server) is an internal loader: a builtin may carry a `service` (background work such as the Telegram bot or GitHub webhook registration) that it starts for active modules; the service is not part of the SDK module contract and is not a user extension API. The git module (`repo`) is an internal builtin group that wires the `repo` capability and the `repo.*` actions.

### Store

Migrations stay append-only. The generic migration adds `quest_facts`, `events`, `cron_state`, `cron_runs` and `webhook_deliveries`, renames `quests.merged` to `completed`, and backfills existing plan, PR and verify data into facts (`plan.*`, `pr.*`, `verify.ok`, status hints). The tables `prs`, `verify_runs` and `messages` stay in the schema, unused; the dead `plan_*`, `question_rounds` and `revision_rounds` columns of `quests` are dropped by the migration that makes `quests.repo_id` nullable.

## The built-in integrations

- `github`: `GithubClient` over Octokit; steps `github.open-pr` (rebase, push, open or reuse a PR with a short body, set the review status, write `pr.*` facts) and `github.merge` (merge policy: auto, max diff lines, protected paths, review and verify requirements, CI green; needs-human on denial; `approve` signal merges); probe `github.pr-status` (emits idempotent events keyed by repo, PR, sha and state, updates status hints; internal); webhook provider `github.hooks`; the service registers repo webhooks when the tunnel URL appears and opens a revert PR on `github.deployment.failed` for recently completed quests (`postMerge.revertOnDeployFailure`).

  CI state: every check run and commit status on the head sha (except `arise/review`) counts. A check run that is not `success`, `neutral` or `skipped` once completed (`failure`, `startup_failure`, `action_required`, `timed_out`, `cancelled`) is a failure, and so is a completed check suite with such a conclusion even when it created no check run (a workflow that failed to start). `modules.github.merge.requiredChecks` (list of check run or status names, default empty) turns the gate explicit: only the listed checks count, a listed check that does not exist yet keeps the quest waiting (a PR can look green before Actions registers its checks), a failed one is a CI failure (the `ci-fixer` runs) and unlisted checks are ignored. With an empty list all checks count and `ciOptional` applies: when the PR has no checks at all, `ciOptional: true` treats that as green, `false` (default) keeps waiting. `ciOptional` is ignored once `requiredChecks` is set. The `github.ci.finished` failure event carries `failed`, the names and short details of the failing checks, which the `ci-fixer` prompt includes. The merge step re-checks CI with the same rule before merging.

  Review and recovery: the quest review approval is posted as the `arise/review` status on the head sha; commits the quest pushes afterwards (`ci-fixer`, `implementer` reactions) inherit it when `github.merge` runs (event `review_carried`), unless a human review requested changes, which blocks auto-merge until it is cleared or the quest is approved by hand. A rebase conflict while opening or updating the PR parks the quest in the penalty zone with `rebase conflict` and leaves the worktree clean; `arise steer <id> "<guidance>"` (for example to rebase and resolve keeping both sides) hands the guidance to the implementer and the pipeline continues, while `arise retry <id>` re-runs the quest from the start. A deduplicated event that is emitted again (the poll sees the same green CI) refreshes its stored time, so a wait entered again after a retry completes on CI that was already green. Registry files edited directly on disk (for example a project `.arise/pipelines/code-quest.yaml`) are read at daemon start or on the next write through the API.

  Pull request body: the quest title, the first part of the plan (at most 1500 characters, cut on a paragraph boundary and ended with `...`) and `Quest <id>`; the full plan stays in the quest.
- `intake`: the default pipeline. Step `intake.route` asks the `orchestrator` bot to either ask questions (`QUESTIONS:`, answered through the same grill flow as the code planner: `plan.state`/`plan.questions`, `answer`/`accept` signals, at most 3 rounds) or route (`ROUTE:` with pipeline, title and prompt, checked against the enabled pipelines, retried twice; the orchestrator never picks a repository, the routed pipeline does). The route step outputs `pipeline`, `title`, `prompt` and the original `facts`; the `dispatch` step of the `intake` pipeline is a `pipeline.call` that starts the child quest with those facts, links it to the intake quest in `quest_links` (kind `call:dispatch:<token>`) and keeps the intake quest waiting until the child finishes; stopping the intake quest stops the child. There is no `intake.dispatch` event or intake service any more. Script start requests without a pipeline set `intake.mode: autonomous` so the orchestrator decides alone. Pipeline `general` with bot `general` handles requests no specific pipeline fits. A start request without a repo still runs `code-quest` on the workspace repository (`~/.arise/workspace`); pipelines that do not use git run without one.
- `code`: steps `code.plan` (grill, direct and auto modes, researcher rounds, question and approval protocol through `signal`) and `code.verify` (commands from `modules.code.verify`); bots `planner`, `researcher`, `implementer`, `reviewer`, `ci-fixer` (Solo Leveling display names and aliases `bellion jima igris tusk beru`); pipeline `code-quest`.
- `telegram`: a Channel (notifications, buttons) plus an HTTP client of the daemon (quest commands, live progress, model settings); it declares `requires: []` and gets no in-process parts. Plugins declare the client parts they need (`control`, `reader`, `events`, `feed`) and `ModuleHost` hands over only those.

## Dashboard

Tabs: Quests, Pipelines, Cron, Webhooks, Notifiers (Work); Bots, Skills, MCP, Tools, Integrations (Build); Sessions, Analytics, Logs (Observe); Config, Keys, Settings (System). Cron lists jobs (watch templates marked, without Run now) with enabled toggle, schedule, action, delivery targets, next run, last status, Run now and history, above the registry editor (fields for every schedule form, `deliver` and the script, agent and pipeline actions). Webhooks lists routes with URL, secret state, signature, filters, transform, delivery and recent deliveries, a send-test form and an editor for all route fields. Notifiers lists the last delivery result of each notifier script above the registry editor, with Validate and Send test notification. Integrations shows the built-ins with status, contributions, problems, enable toggle and config. The Cron tab also lists watch instances (status, origin, parameters, interval, time left, binding, last run, Run now, Runs history, Stop or Restart), a form to start an on-demand watch from any enabled template (parameters, TTL, interval, optional quest or OpenCode session); templates are edited in the cron editor. Shortcuts: `g i` integrations, `g j` cron, `g w` webhooks, `g n` notifiers.

## Recovery

A recovery layer (`docs/recovery.md`) keeps quests moving: per-step `timeoutMin` and `idleMin` guards (aborting the agent session or killing the script, `on.timeout` loop rule), the quest `maxMinutes` enforced while a step runs, a generic error classifier with backoff retries and quota pauses (`fallbackModels`, scripts answer `retry` or exit 75), resume from the stored step checkpoint after a daemon restart, retry/skip/goto/edit-facts/interrupt controls, `maxWaitMin` and `remindMin`, watcher health events, a five-minute watchdog and `arise doctor`. It lives in `packages/core/src/recovery` plus the executor (`quest-executor.ts`, the class `QuestExecutor` that runs a quest), `fsm/`, `engine/settle.ts` and `dispatcher.ts`; the server adds `watchdog.ts`, `doctor.ts` and the control routes.

## Behaviour changes versus v4

- P11: configuration/script bundles install as packs, with deterministic locks, trust review, namespace/layer resolution and per-pack settings. Bundled code/github/intake assets are builtin packs; Telegram remains a Channel/client. See [Packs](packs.md). The only core change is an optional generic guardrail file resolver; without it, the previous filesystem lookup is unchanged.

- Phase C: wait v2 uses `with.triggers` plus attempt-scoped `wait.resolve`; `until`, `failOn` and `react` are rejected on wait v2. Reactions are explicit steps and loop rules; legacy selectors migrate automatically and unsupported reactions produce actionable diagnostics. Wait matching now uses the same durable Trigger/jobs/outbox path as other event-driven actions.

- Step control flow runs on an explicit state machine (`fsm/`, table `step_transitions`). An unhandled error from a step (a crashed agent, a missing agent) now ends the step as `fail` with the message as its detail and blocks the quest with `error: <message>`; before, the step stayed `running`. A retry or Re-arise therefore resumes it with "the previous attempt stopped: <message>" instead of "the daemon restarted".
- Signals are `decide`, `message`, `resume` and `stop`. The v1 routes and CLI commands keep working through a compatibility layer. A text sent as feedback while a plan or the intake orchestrator is waiting for answers is read as the answer (the step decides what a `message` means). Quest-level `reject` is still `stop`. At an `approval` action, `decide reject` fails the step; the gate parks in `needs_human` (display status `wait`) until a `decide`.
- Pipeline YAML uses `uses:` + `with:` (v1 `kind:` and flat fields still load with a deprecation). Bots live in `agents/` (`bots/` still loads). Cron and webhooks use `then: { uses, with }` (v1 `action` / `actions` still load). `arise migrate-config` rewrites files.
- `revise` replaces `changes` for the outcome and for `on.changes` (the old spelling is still read in YAML and script output). The step status, `loops` and `on` keys in the HTTP API still say `changes`.
- Skipped steps are recorded as the state `skipped`; the `skipped:` text in the step detail is display only.
- Phase 4: quests may have no repository, git moved out of core and the SDK (`packages/builtins/src/git/`), `quests.branch/worktree/pushed` became `ref/workdir/published`, labels replace tenants (`limits.byLabel`), timeline events are `quest.blocked|restarted|completed`, `Ports.notifier`, the SDK `WorkspacePort`, `Module.setup`, `IntegrationSet` and `IntegrationHost` are gone (`ModuleSet`, `ModuleHost`, `Builtin.service`), config `integrations`/`extensions` became `modules` and `workspace.baseBranch` became `workspace.base` (old spellings still read with a deprecation note, `arise migrate-config` rewrites them), `commit:` and `push:` in loop and `react` rules became `checkpoint:` and `publish:`, `{{diff}}` became `{{repo.diff}}`.
- The last migration adds `step_state.state` (filled from `quest_steps.status` and the pause), the table `step_transitions` and renames the `changes` loop counters to `revise`.

## Behaviour changes versus v3

- Retry (`arise retry`, Re-arise) continues from the step that failed instead of restarting the pipeline (`--from-start` restarts); a daemon restart resumes an interrupted step instead of blocking the quest.
- User extensions are gone. `~/.arise/extensions/<id>/index.ts` and `<project>/.arise/extensions/` are not loaded; `examples/extensions/` is deleted; `arise extension` became `arise integration` (list, enable, disable); `GET /api/extensions` became `GET /api/integrations`; the Extensions tab became Integrations. The built-ins moved from `extensions/` to `packages/builtins`, and the config section `extensions.<id>` is now `integrations.<id>` (the old name is still read).
- Cron `action: probe` is removed (probes are internal to the built-ins). Use `kind: script`.
- Webhook deliveries answer `202 accepted` and finish in the background instead of answering `200 events n, actions n`; `POST /api/webhooks/:id/test` stays synchronous.
- New: the `script` step kind, `kind: script` cron and agent `model` pin, schedule forms, `deliver`, notifiers, webhook `signature`, `events`, `transform`, `prompt`, `deliver`, `deliverOnly`, `coalesce` and `rateLimitPerMin`, and the webhook `agent` action.

## Behaviour changes versus v2

- `defaults/` no longer holds bots, the `code-quest` pipeline or watchers; they ship in the built-in code integration. Config sections `verify`, `merge`, `plan`, `postMerge` moved under `integrations.code` and `integrations.github`; `merge.baseBranch` is `workspace.baseBranch`; `verify.summarizer` is `summarizer`; `research` was dropped.
- v2 per-step watchers became `wait.until/failOn/react/poll`; nudges (fixer messages) became `react` rules; `quest.steer` events replace nudging the resume bot.
- Schedule and webhook triggers became cron jobs and webhooks. Starting a quest from a labelled GitHub issue is now an explicit webhook action (`examples/arise/webhooks/github.yaml`).
- Telegram is a built-in integration (`integrations.telegram`); `arise plugin` became `arise integration`.
- Waiting steps are woken by events and by their poll, not by a 15 s global reconcile loop.
- The default notification locale is `en` (was `vi`); set `notify.locale` or `ARISE_LOCALE` for another language. The daemon no longer writes `process.env` or `~/.arise/.env`.
- `POST /webhooks/github` was removed (Phase 8): every webhook goes through `POST /hooks/:id`.

## Deferred

- A private company integration (explicitly out of scope).
- Sub-pipelines, `when`, `gate`, `budget`.
- Sandboxing, per-script permissions or resource limits beyond the timeout and the output cap.
- Per-event kind filters for script steps that re-run on every bus event while waiting (they re-run on each poll tick and on any event; keep scripts idempotent).

## Acceptance

- `bun run check` is green; `code-quest` end-to-end tests with fakes cover plan to merge, loops, CI failure, review changes, steering, resume and webhook-driven completion; script tests cover the runner, step outcomes including `wait` polling, cron state, events and schedules, webhook signatures, transforms, coalescing, `deliverOnly`, agent actions and notifier fan-out.
- Disabling or breaking a built-in integration leaves the daemon running and lists the problems; its pipelines are rejected clearly.
- `git status` in the arise repo stays clean when bots, pipelines, cron jobs, webhooks, notifiers and scripts are added through the dashboard.
