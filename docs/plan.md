# Arise — plan v3 (generic core, extensions)

Status: implemented on `feat/generic-platform`. Supersedes plan v2 (registries plus a GitHub-shaped core), which stays in git history.

Arise is a generic, project-agnostic orchestrator over the OpenCode coding agent. The core runs DAG pipelines, keeps quests, an event bus, cron jobs and webhooks, and validates extensions. Everything domain specific (GitHub, plan and verify, the code-quest bots, Telegram, anything private) lives in extensions behind the `@arise/sdk` interface.

## Goals

1. Pipelines are data: ordered or parallel steps in YAML, editable from the dashboard.
2. Every step binds its own agent, skills, tools and MCP servers.
3. The core contains no domain vocabulary. `scripts/rules.ts` fails the build if domain words (pull request, vcs, github, merge policy, the default bot names, telegram) appear in `packages/core/src`.
4. Domain behaviour arrives as extensions that must pass validation to load. GitHub, code-quest and Telegram are bundled sample extensions loaded through the same interface as user extensions.
5. Waiting is event based: steps wait for events, optionally with a per-quest temporary poll. Cron jobs and webhooks are the two ways the outside world starts work or produces events.
6. Anything user-defined lives in `~/.arise/` or a project's `.arise/`, never in this repo.

## Non-goals

- No hosted service; everything runs on loopback.
- No sandboxing of extensions: they run in-process, as trusted code.
- Sub-pipelines (`kind: pipeline`) are still rejected with a clear message.

## Vocabulary

| Term             | Meaning                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Quest            | one unit of work run through a pipeline                                                                                |
| Pipeline         | named DAG of steps                                                                                                     |
| Step             | one node. Core kinds: `agent`, `shell`, `approval`, `wait`, `notify`. Extensions add namespaced kinds (`github.merge`) |
| Bot              | an agent definition: role, model, prompt, access, defaults                                                             |
| Skill, Tool, MCP | as before: SKILL.md folder, callable command, configured MCP server                                                    |
| Event            | named, validated payload stored in the `events` table; the only way a waiting step learns about the outside world      |
| Facts            | per-quest key/value store (`quest_facts`) that extensions write to and templates read from                             |
| Cron job         | scheduled or manual run of a pipeline, an agent, or a probe. Replaces watchers and schedule triggers                   |
| Probe            | extension code that inspects something once and returns events; run by cron jobs and by `wait.poll`                    |
| Webhook          | inbound route `POST /hooks/<id>` with verification, filter and actions (emit event, start pipeline, run cron job)      |
| Extension        | TypeScript module defined with `defineExtension`; contributes steps, probes, events, webhook providers, ports, setup   |

"Watcher", "trigger" and "plugin" no longer exist. Pipelines that still declare `watchers:` fail validation with a message pointing at `wait.until` / `wait.poll`.

## Architecture

```
packages/sdk          @arise/sdk: defineExtension/defineStep/defineProbe, ports, host and step contexts, API_VERSION
packages/core         DAG engine, quests, store + migrations, event bus, cron service, webhook helpers, registries, extension validation
packages/adapters     opencode runtime, git workspace, shell runner
packages/server       daemon, REST + SSE, webhook router, cron executor, extension host, registry store
packages/dashboard    console UI
packages/cli          thin HTTP client
packages/mcp          MCP server
extensions/github     pull requests, CI/review events, merge policy, GitHub webhook provider
extensions/code       code.plan, code.verify, five bots, code-quest pipeline
extensions/telegram   notifier + quest control
defaults/             generic tools, skills, MCP definitions
```

Layering (enforced by `scripts/rules.ts`): `sdk` imports nothing from arise; `core` imports only `sdk` (core re-exports the sdk so consumers import one place); `adapters` import `core`/`sdk`; `server` imports `core`, `adapters`, `sdk`; `cli` and `mcp` talk to the daemon over HTTP only; `extensions/*` import only `@arise/sdk`. Core keeps no domain words, no vcs/verify/plan code, no config sections for them.

### Ports

`@arise/sdk` defines `RuntimePort` (agents), `WorkspacePort` (worktrees), `ShellPort` (run commands), `NotifierPort`, plus transcript and accounts ports. The old `VcsPort` and `VerifyPort` are gone: the github extension owns its client, the code extension runs verification through `ShellPort`. An extension may replace `runtime`, `workspace`, `shell` or `notifier` through `ports`.

### Pipeline model

A pipeline is a DAG; independent steps run in parallel (only one `worktree-write` step at a time). The engine knows `StepKind { parallelSafe, run, signal? }` and the outcomes `success | fail | changes | wait | halt`. Loops (`on.fail`, `on.changes` with `goto`) stay bounded by `maxLoops` and `limits.maxFixLoops`. A quest completes when every step succeeded (`quests.completed`, no merge concept); display status is derived at read time from generic step statuses plus an optional status hint an extension stores as a fact (`hint: { status, lane }`). Lanes: `needs_you`, `working`, `waiting`, `ready`, `cleared`.

```yaml
steps:
  - id: ci
    kind: wait
    needs: [pr]
    until:
      - { event: github.ci.finished, match: { repo: "{{pr.repo}}", pr: "{{pr.number}}", state: success } }
    failOn: { event: some.ext.failed, match: { id: "{{pr.number}}" } }
    poll: { every: 60s, probe: github.pr-status, with: { pr: "{{pr.number}}" } }
    react:
      - event: github.ci.finished
        match: { pr: "{{pr.number}}", state: failure }
        bot: ci-fixer
        prompt: "CI failed on {{event.sha}}. Fix it and push."
        push: true
```

`wait` semantics: events emitted after the step began are evaluated; `failOn` fails the step; each matching `react` event runs its bot once (idempotent per event id, bounded by fix loops) and the step keeps waiting; `until` completes it. While waiting with a `poll`, the engine creates a temporary cron job `quest:<quest>:<step>` that runs the probe every interval and removes it when the step ends, fails or the quest stops. `quest.steer` events (from `arise steer`, Telegram, the dashboard) can be handled by a `react` rule.

### Event bus

`events(id, name, key, payload, source, created_at)` plus a unique `(name, key)` index for idempotency, with change-data-capture rows. `emit(name, payload, key)` validates the payload against the declaring extension's schema (`quest.*` and `custom.*` are free). Emitting wakes every waiting quest, which re-evaluates its `wait` step.

### Cron

`cron/<id>.yaml`: `schedule` (cron expression, `every 2h`, `once <ISO>`), `timezone`, `enabled`, `concurrency: skip|parallel`, `catchUp`, and an action: `pipeline` (pipeline, repo, prompt, facts), `agent` (bot, prompt, skills, workdir) or `probe` (probe, with). `enabled` toggles scheduled running only; "run now" always works, even disabled; no `schedule` means manual or webhook only. State lives in `cron_state` (next run), history in `cron_runs` (`job`, `trigger: scheduled|manual|webhook|quest`, `status: running|success|fail|skipped`, started/finished, detail, events emitted). An overlapping trigger under `concurrency: skip` is recorded as `skipped`; missed runs after downtime are not replayed unless `catchUp` (then once). Temporary quest jobs have no toggle.

### Webhooks

`webhooks/<id>.yaml`: `secret` (env var name), `verify` (`hmac-sha256` with header and prefix, or an extension provider), `parser` (extension provider that maps the delivery to events), `deliveryHeader` (dedupe), `filter`, and `actions`: `emit` an event with `payloadMap`, start a `pipeline`, or trigger a `cron` job. Deliveries are recorded in `webhook_deliveries`. The github extension provides `github.hooks`: signature verification and mapping of `pull_request`, `pull_request_review`, `check_suite`, `check_run` and `deployment_status` deliveries to `github.ci.finished`, `github.review.changes`, `github.pr.conflict`, `github.pr.merged` and `github.deployment.failed`.

### Extensions

See `docs/extensions.md`. Load order: `extensions/` in the repo, `~/.arise/extensions/<id>/index.ts`, `<project>/.arise/extensions/<id>/index.ts`. Validation: compatible `apiVersion`, valid schemas, namespaced unique ids, `requiredEnv` present, `extensions.<id>` config parses. An invalid extension is disabled with a problem list; pipelines using it are rejected with a message naming the extension and its state. The host exposes quests, repos, events, activity, accounts, the public tunnel URL and control actions to `setup`.

### Store

Migrations stay append-only. The generic migration adds `quest_facts`, `events`, `cron_state`, `cron_runs` and `webhook_deliveries`, renames `quests.merged` to `completed`, and backfills existing plan, PR and verify data into facts (`plan.*`, `pr.*`, `verify.ok`, status hints). The old plan and PR columns and tables stay in the schema, unused.

## The bundled extensions

- `github`: `GithubClient` over Octokit; steps `github.open-pr` (rebase, push, open or reuse a PR, set the review status, write `pr.*` facts) and `github.merge` (merge policy: auto, max diff lines, protected paths, review and verify requirements; needs-human on denial; `approve` signal merges); probe `github.pr-status` (emits idempotent events keyed by repo, PR, sha and state, updates status hints); webhook provider `github.hooks`; `setup` registers repo webhooks when the tunnel URL appears and opens a revert PR on `github.deployment.failed` for recently completed quests (`postMerge.revertOnDeployFailure`).
- `code`: steps `code.plan` (grill, direct and auto modes, researcher rounds, question and approval protocol through `signal`) and `code.verify` (commands from `extensions.code.verify`); bots `planner`, `researcher`, `implementer`, `reviewer`, `ci-fixer` (Solo Leveling display names and aliases `bellion jima igris tusk beru`); pipeline `code-quest`.
- `telegram`: notifier, live progress, quest control commands and model settings, started through `setup`.

## Dashboard

Tabs: Quests, Pipelines, Cron, Webhooks (Work); Bots, Skills, MCP, Tools, Extensions (Build); Sessions, Analytics, Logs (Observe); Config, Keys, Settings (System). Cron lists jobs with enabled toggle, schedule, next run, last status, Run now and history, above the registry editor. Webhooks lists routes with URL, secret state, recent deliveries and a send-test form. Extensions shows status, contributions, problems, enable toggle and config. Shortcuts: `g x` extensions, `g j` cron, `g w` webhooks; the watchers, triggers, schedules and plugins tabs and shortcuts are gone.

## Behaviour changes versus v2

- `defaults/` no longer holds bots, the `code-quest` pipeline or watchers; they ship in `extensions/code`. Config sections `verify`, `merge`, `plan`, `postMerge` moved under `extensions.code` and `extensions.github`; `merge.baseBranch` is `workspace.baseBranch`; `verify.summarizer` is `summarizer`; `research` was dropped.
- Watchers became `wait.until/failOn/react/poll`; nudges (fixer messages) became `react` rules; `quest.steer` events replace nudging the resume bot.
- Schedule and webhook triggers became cron jobs and webhooks. Starting a quest from a labelled GitHub issue is now an explicit webhook action (`examples/webhooks/github.yaml`).
- Telegram is an extension (`extensions.telegram`); `arise plugin` became `arise extension`.
- Waiting steps are woken by events and by their poll, not by a 15 s global reconcile loop.
- `POST /webhooks/github` remains as an alias of `POST /hooks/github`.

## Deferred

- A private company extension (explicitly out of scope).
- Sub-pipelines, per-step `retry`/`timeoutMin`, `when`, `gate`, `budget`.
- Hot reload of extension code (config and registries reload; changed `index.ts` needs a daemon restart).
- Per-extension permissions or isolation.

## Acceptance

- `bun run check` is green; `code-quest` end-to-end tests with fakes cover plan to merge, loops, CI failure, review changes, steering, resume and webhook-driven completion.
- Disabling or breaking an extension leaves the daemon running and lists the problems; its pipelines are rejected clearly.
- `git status` in the arise repo stays clean when bots, pipelines, cron jobs, webhooks and extensions are added through the dashboard.
