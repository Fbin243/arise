# Architecture

Arise is a local durable pipeline runner. A quest runs a named DAG of actions; actions invoke agents, scripts, approvals, child pipelines and event-driven waits. Configuration is strict YAML, while user-defined computation runs in external scripts. Scripts are trusted processes, not sandboxed code.

The SDK `API_VERSION` is 1. Configuration accepts `configVersion: 1` and defaults to it when omitted. Packs declare SDK compatibility ranges.

## Package boundaries

- `packages/sdk`: contracts, capabilities, runtime/script ports, signals and protocol constants; imports no arise package.
- `packages/core`: generic execution, registries, events, jobs, recovery and SQLite repositories; imports only SDK.
- `packages/adapters`: runtime and process implementations, including OpenCode, LLM/ACP support, scripts, shell and scratch directories; imports core and SDK.
- `packages/builtins`: statically registered domain integrations and bundled assets; imports SDK and the HTTP client.
- `packages/server`: composition root, application services, HTTP routes and infrastructure; wires core, adapters and built-ins.
- `packages/client`: typed Hono client and stream transport; imports SDK and only the `AppType` type from the server.
- `packages/cli`, `packages/mcp`, `packages/dashboard`: daemon clients, not store clients.

`defaults/` contains generic registry assets; `examples/` contains sample configuration and scripts. User configuration belongs only in the arise home or a project's `.arise/`.

Layering and core vocabulary restrictions are enforced by `scripts/rules.ts`. Domain behavior such as repository operations and provider-specific events belongs in built-ins, never core. SQL and prepared statements live under core `store/`; repositories use Kysely. Migrations are append-only.

## Composition and configuration

`packages/server/src/boot/` constructs ports, secrets, runtime registry, telemetry, module host and `QuestService`. It loads registered repositories, resolves configuration, starts HTTP listeners and automation, then recovers interrupted work.

`QuestService` composes commands, queries, configuration, automation and recovery. Integration modules are registered statically; users cannot add application modules loaded into the daemon. They add registry declarations and executables instead.

Built-in settings live under `modules.<id>`. Invalid modules are disabled with problems; pipelines referencing unavailable contributions are rejected. Global settings and registry entries resolve across bundled assets, packs, user and project layers. Writes through the API reload affected configuration. See [Configuration](config.md) and [Packs](packs.md).

## Execution and state

Pipeline steps use `uses` to name an action and `with` for its validated options. Dependencies form a DAG. Independent work may execute concurrently, subject to quest budgets, labels, semaphores and workspace-write constraints.

The step FSM stores control state in `step_state`: `pending`, `ready`, `running`, `succeeded`, `failed`, `retry_wait`, `paused`, `waiting`, `needs_human`, `skipped`, `cancelled`. A pure transition function decides the next state and effects; its imperative shell applies state, counters and transition records transactionally. Asynchronous effects are executed outside that transaction.

Action outcomes include `success`, `fail`, `revise`, `wait`, `halt`; script actions additionally accept `retry`. Bounded `on.fail`, `on.revise`, `on.timeout` rules reset selected work. Infrastructure failures use typed errors and durable retry/quota timers rather than consuming repair loops.

Quest display state and lanes are derived at read time from control state and hints. Step API responses still read a **temporary `quest_steps` projection**, including persisted display status and detail. This is planned architectural debt, not the control-state authority: `step_state` drives execution and `step_transitions` provides its audit trail. The API exposes `revise` for revision outcomes.

Facts (`quest_facts`) hold quest data, not retry/pause counters. Step outputs are separately addressable through `steps.<id>.outputs`; a facts/output compatibility bridge remains for built-in output declarations.

## Request routing

Every start of work enters through one service, `RequestService.submit`, behind `POST /api/requests`. The CLI, MCP, dashboard, chat integrations, webhook, cron and watcher starts and module starts all call it; only an explicit pipeline start (`--pipeline`, `/pipelines/:id/run`) names the pipeline itself, and it still goes through `submit`. The service builds a `request.received` event and resolves it with the pure resolver in core (`routing/`): an explicit pipeline, then a channel `pipeline:` shorthand, then the first matching entry of `routes:` (static `match`/`if`, or a `route` script of kind `route`). There is no default pipeline; an unmatched request is rejected with the list of enabled pipelines.

An accepted request records `request.received`, creates the quest and records `quest.routed` in one transaction; the decision (`by`, `rule`, `request`) is also stored as the quest fact `route`. A rejection records `request.rejected`. A repeated idempotency key returns the original outcome and creates nothing. Only the daemon's ingress may emit `request.*` and `quest.routed`. The LLM tier is an ordinary pipeline (the built-in `router`) that a route selects: it asks questions if allowed and calls the chosen pipeline as a child quest, restricted to the allowlist in its `with`.

`POST /api/routes/test` and `arise route test` run the same resolver without writing anything, and the dashboard Routes page uses them. Resolutions are counted in `arise_routes_total`. Quest display state never stores routing; the route is read from facts.

## Events and durable jobs

The event bus persists named payloads with source and optional idempotency key. A unique event-name/key index deduplicates emissions. Declared event schemas validate payloads. Triggers match relative payload fields or restricted expressions and schedule actions; every matching trigger can run.

Templates and conditions read payloads through `event`; `eventName`, `eventSource`, `eventKey` are separate metadata roots. Webhook payloads are `{ body, headers, query?, repo }`.

Durable jobs, timers, outbox records and worker leases coordinate asynchronous execution. Waiting steps bind triggers to a specific waiting attempt and cursor. Stale or duplicate jobs cannot resolve later waits. Optional watcher jobs poll external state through the same event system.

Child calls persist quest links and wait for child completion. Restart adopts existing children. Cancelling or redoing a parent stops active children and schedules compensation. Recovery, time budgets, automatic resume and watcher health are covered in [Recovery](recovery.md).

## Ports and scripts

Runtime ports own agent sessions and support execution/abort. Session records retain runtime ownership so continuation and watcher delivery reach the correct runtime. Repository operations are behind an internal port implemented by the repository built-in; core does not contain repository-specific logic.

The script port executes a file with JSON stdin and captures bounded stdout/stderr. Every surface uses protocol 1, with kinds `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`. Surface code interprets the result rather than loading user source. See [Scripts](scripts.md).

With a repository, a quest uses a repository workdir. Without one, agent work can use a plain scratch directory under `workspaces/`, removed at completion unless retained. Actions requiring repository capabilities reject repository-free execution.

## OpenCode runtime isolation

The daemon owns one private OpenCode server (pinned to OpenCode 2.3.0) on a free loopback port behind a random password. It runs with its own config, data, state, cache and home under `$ARISE_HOME/runtime/opencode`,. The machine and user scope is blocked: the server never reads `~/.config/opencode`, `~/.claude`, `~/.agents` or a user's OpenCode database and credentials. The target repository scope is not blocked: inside a worktree OpenCode behaves like regular OpenCode and loads the repository's `AGENTS.md`, `.claude/` and `.opencode/` skills, `opencode.json(c)` and `.opencode/` configuration. Sessions live in that server's own database, so they never appear in a user's OpenCode. The adapter health-checks the server, restarts it after a crash, compares its reported version with the pin (a mismatch is logged, nothing else changes) and stops it with the daemon. All sessions and worktrees share this one process.

Permissions are enforced by OpenCode, not described in prompts. On every registry load the adapter generates the server configuration: built-in agents are disabled, the default agent denies everything, and every OpenCode-runtime agent `x` becomes the agent `arise-x`. Each session is created on that agent with an ordered rule list that starts with a deny-all rule, then the always-safe baseline, then only what the agent's bindings declare. OpenCode drops tools that are denied outright from the model's tool list and rejects the rest at call time. An agent that does not declare a skill or MCP server cannot see, load or call it.

| Declaration                                            | OpenCode rules                                                                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| baseline                                               | allow `read`, `glob`, `grep`, `list`, `todowrite`, `todoread`                                                                |
| `permissions.workspace: write`                         | allow `edit` (covers `edit`, `write`, `patch`); `read` leaves `edit` denied                                                  |
| every agent                                            | deny `external_directory`, `question`, `subagent`, `execute`, `browser`, `generate_image` and the session/worktree utilities |
| tool bindings                                          | allow `shell` for `<command> <args> *` of each bound tool only                                                               |
| skill bindings                                         | allow `skill` for that skill's generated id; skill text is materialized as an OpenCode skill, not pasted into the prompt     |
| MCP bindings                                           | register `mcp.servers.arise-<id>-<digest>`; allow `<server>_*` and that server's resources only for agents that bind it      |
| `runtimeOptions.opencode.tools.webfetch` / `websearch` | allow the matching action                                                                                                    |

Tool classification is a static table for the pinned version (`runtime-opencode/policy.ts`), because OpenCode 2.3.0 exposes no tool catalog. A test fails when a tool documented for that version is missing from the table; at runtime, an unlisted tool name seen in session events is logged once and stays denied by the deny-all rule. Any permission question OpenCode raises is rejected and logged, so a session never waits for a human.

Two hard policies in the generated configuration cannot be undone by repository configuration, because OpenCode evaluates policies from the broader (global) configuration after the narrower (project) ones: `tool.use` deny on `external_directory:*`, and `plugin.use` deny on `*`. Repository files can add agents, skills, MCP servers, commands and `permissions`, but a repository plugin is never loaded and no tool reaches outside the worktree. Agent permissions that arise sets on each session still apply last.

Security note (trusted repositories): repository configuration can widen what arise agents see and may do inside the worktree, for example by adding MCP servers or instructions. arise accepts this as a trusted-repository risk, the same as running OpenCode in that repository by hand. OpenCode also searches for configuration and `AGENTS.md`/`CLAUDE.md` from the worktree up to the filesystem root, so files in directories above the repository are loaded too; arise logs a warning for each such file it finds.

Changing the generated configuration needs an OpenCode reload, which interrupts running steps. The adapter therefore applies it only after in-flight runs finish and holds new runs back for the duration; configurations that do not change cause no reload. A session reused by a different agent is switched to that agent and its permissions before the next prompt.

Known limits (tracked for later): shell commands still inherit the daemon environment; no scoped API tokens or OS sandbox exist for allowed shell commands; `opencode_worktree_remove` uses the `edit` action, so write agents can see it, but the server records no worktrees because creation is denied.

## Automation and notifications

Cron entries schedule a `then` action; manual runs use the same execution path. Watch templates produce persisted instances with parameters, state, cadence and expiration. Instances may run in the background or bind to a quest/session.

Webhook admission verifies signatures/tokens, filters subscriptions and payloads, checks rate limits and deduplicates deliveries before accepting asynchronous work. Parsers normalize bodies or emit provider events; `then` actions execute through triggers. Delivery history records processing outcomes.

Channels fan notifications out to log, Telegram and configured send scripts. Project channels are scoped to project quests. Channel `events` filters use actual notification kinds such as `quest.completed` and `quest.blocked`.

## HTTP and security

The main loopback listener serves the authenticated API and dashboard. Bearer credentials are generated privately or supplied through `ARISE_API_TOKEN`. Browser login exchanges a short-lived single-use code for a session cookie. Browser-session writes require an allowed Origin; the minimal health route is public.

A separate loopback webhook listener serves only hooks and health. Optional cloudflared tunneling targets that listener, not the API. Secrets stay in the home environment/state, not configuration payloads. See [Setup](setup.md) and [HTTP API](api.md).

The dashboard, CLI, MCP and Telegram use HTTP rather than direct store access. SSE provides CDC changes and live activity; logs and metrics have authenticated endpoints.

## Storage and observability

SQLite stores quests, facts/outputs, state/transitions, sessions, events, jobs, cron/watch state, webhook deliveries and pack metadata. The unused `prs`, `verify_runs` and `messages` tables have been removed by an append-only migration. Before pending migrations on an existing database, startup creates a consistent backup and refuses to migrate if backup fails.

Structured logs include execution identifiers where available. Telemetry provides job, step, agent and script spans plus metrics. Optional OTLP export is configured at user scope; no exporter is enabled by default. The watchdog and doctor expose operational health independently of quest success.
