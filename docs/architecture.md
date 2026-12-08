# Architecture

Arise is a local durable pipeline runner. A quest runs a named DAG of actions; actions invoke agents, scripts, approvals, child pipelines and event-driven waits. Configuration is strict YAML, while user-defined computation runs in external scripts. Scripts are trusted processes, not sandboxed code.

The SDK `API_VERSION` is 1. Configuration accepts `configVersion: 1` and defaults to it when omitted. Packs declare SDK compatibility ranges.

## Package boundaries

- `packages/sdk`: contracts, capabilities, runtime/script ports, signals and protocol constants; imports no arise package.
- `packages/core`: generic execution, registries, events, jobs, recovery and SQLite repositories; imports only SDK.
- `packages/adapters`: OpenCode runtime, scripts, shell and scratch directories; imports core and SDK. The SDK runtime interface and core runtime registry remain independent of the installed adapter.
- `packages/builtins`: statically registered domain integrations and bundled assets; imports SDK and the HTTP client.
- `packages/server`: composition root, application services, HTTP routes and infrastructure; wires core, adapters and built-ins.
- `packages/client`: typed Hono client and stream transport; imports SDK and only the `AppType` type from the server.
- `packages/cli`, `packages/mcp`, `packages/dashboard`, `packages/desktop`: daemon clients, not store clients. The desktop shell imports no arise package.

`defaults/` contains generic registry assets; `examples/` contains sample configuration and scripts. User configuration belongs only in the arise home or a project's `.arise/`.

Layering and core vocabulary restrictions are enforced by `scripts/rules.ts`. Domain behavior such as repository operations and provider-specific events belongs in built-ins, never core. SQL and prepared statements live under core `store/`; repositories use Kysely. Migrations are append-only.

## Composition and configuration

`packages/server/src/boot/` constructs ports, secrets, runtime registry, telemetry, module host and `QuestService`. It loads registered repositories, resolves configuration, starts HTTP listeners and automation, then recovers interrupted work.

`QuestService` composes commands, queries, configuration, automation and recovery. Integration modules are registered statically; users cannot add application modules loaded into the daemon. They add registry declarations and executables instead.

Built-in settings live under `modules.<id>`, and the same key decides whether the bundled pack of that integration is enabled (see [Packs](packs.md#resolution-and-configuration)); installed packs are enabled through `packs.<id>`. Invalid modules are disabled with problems; pipelines referencing unavailable contributions are rejected. Global settings and registry entries resolve across bundled assets, packs, user and project layers. Writes through the API reload affected configuration. See [Configuration](config.md) and [Packs](packs.md).

## Execution and state

Pipeline steps use `uses` to name an action and `with` for its validated options. Dependencies form a DAG. Independent work may execute concurrently, subject to quest budgets, labels, semaphores and workspace-write constraints.

The step FSM stores control state in `step_state`: `pending`, `ready`, `running`, `succeeded`, `failed`, `retry_wait`, `paused`, `waiting`, `needs_human`, `skipped`, `cancelled`. A pure transition function decides the next state and effects; its imperative shell applies state, counters and transition records transactionally. Asynchronous effects are executed outside that transaction.

The action-result contract includes `success`, `fail`, `revise`, `wait`, `halt`, `timeout`, `retry` and `pause`. The built-in script action accepts only `success`, `fail`, `revise`, `wait` and `retry` in JSON output; execution failures can also become timeouts, infrastructure retries or quota pauses.

Bounded `on.fail`, `on.revise` and `on.timeout` rules reset selected work. Infrastructure failures use typed errors and durable retry/quota timers rather than consuming repair loops.

Quest display state and lanes are derived at read time from control state and hints. Step API responses read the `quest_steps` projection, which persists display status and detail for compatibility. This projection is not the execution authority: `step_state` drives execution and `step_transitions` records its audit trail. The API exposes `revise` for revision outcomes.

Facts (`quest_facts`) hold quest data, not retry/pause counters. Step outputs are separately addressable through `steps.<id>.outputs`; a facts/output compatibility bridge remains for built-in output declarations.

## Request routing

Every start of work enters through `RequestService.submit`, behind `POST /api/requests`. The CLI, MCP, dashboard, chat integrations, webhooks, cron, watchers and modules use this service. An explicit pipeline start (`--pipeline`, `/pipelines/:id/run`) names the pipeline but still goes through `submit`.

The service builds a `request.received` event and uses the resolver in core (`routing/`): explicit pipeline first, then the deprecated channel `pipeline:` shorthand, then the first matching `routes:` entry. Rules use static `match`/`if` conditions or a script of kind `route`. There is no default pipeline; an unmatched request is rejected with the list of enabled pipelines.

An accepted request records `request.received`, creates the quest and records `quest.routed` in one transaction. Its decision (`by`, `rule`, `request`) is also stored as the quest fact `route`. A rejection records `request.rejected`. A repeated idempotency key returns the original outcome and creates nothing. Only the daemon's ingress may emit `request.*` and `quest.routed`.

The built-in `router` is an ordinary pipeline selected by a route, not a separate ingress path. It asks questions if allowed and calls the chosen pipeline as a child quest, restricted to the allowlist in its `with`.

`POST /api/routes/test` and `arise route test` resolve a request without creating a quest or recording ingress/routing events. Route and filter scripts still execute with the daemon's authority and may have side effects. The dashboard Routes page uses this preview. Accepted and rejected submissions, not previews, increment `arise_routes_total`. Routing decisions are read from quest facts, not stored as quest display state.

## Events and durable jobs

The event bus persists named payloads with source and optional idempotency key. A unique event-name/key index deduplicates emissions. Declared event schemas validate payloads. Triggers match relative payload fields or restricted expressions and schedule actions; every matching trigger can run.

Templates and conditions read payloads through `event`; `eventName`, `eventSource`, `eventKey` are separate metadata roots. Webhook payloads are `{ body, headers, query?, repo }`.

Durable jobs, timers, outbox records and worker leases coordinate asynchronous execution. Waiting steps bind triggers to a specific waiting attempt and cursor. Stale or duplicate jobs cannot resolve later waits. Optional watcher jobs poll external state through the same event system.

Child calls persist quest links and wait for child completion. Restart adopts existing children. Cancelling or redoing a parent stops active children and schedules compensation. Recovery, time budgets, automatic resume and watcher health are covered in [Recovery](recovery.md).

## Ports and scripts

Runtime ports own agent sessions and support execution/abort. Session records retain runtime ownership so continuation and watcher delivery reach the correct runtime. Repository operations are behind an internal port implemented by the repository built-in; core does not contain repository-specific logic.

Progress events are separate from the correlated terminal response. Structured agent values are schema-validated before becoming action outputs and replace that step's visible output snapshot. See [terminal agent results](insights/terminal-agent-results.md) for the transport contract, guardrail boundaries and upgrade constraints.

The script port executes a file with JSON stdin and captures bounded stdout/stderr. Every surface uses protocol 2, with kinds `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`. Surface code interprets the result rather than loading user source. See [Scripts](scripts.md).

With a repository, a quest uses a repository workdir. Without one, agent work can use a plain scratch directory under `workspaces/`, removed at completion unless retained. Actions requiring repository capabilities reject repository-free execution.

## OpenCode runtime isolation

The daemon owns one private OpenCode server on a free loopback port behind a random password. All arise instances use one user-level binary at `$HOME/.local/share/arise/runtime/opencode`, never the personal binary on `PATH`. The exact `@opencode/client` dependency pins the runtime; executable and server version mismatches are rejected, including after restarts. All sessions and worktrees of one daemon share its process; separate daemons keep separate processes and state.

The server uses separate configuration, data, state, cache and home paths under `$ARISE_HOME/runtime/opencode`, rather than the user's OpenCode configuration, database or saved credentials. Sessions belong to this private server and do not appear in the user's OpenCode service. The adapter health-checks the process, restarts it after a crash and stops it with the daemon.

Repository guidance is still loaded: `AGENTS.md`, `.claude/` and `.opencode/` skills, `opencode.json(c)` and `.opencode/` configuration. OpenCode can also load configuration and `AGENTS.md`/`CLAUDE.md` from ancestor directories up to the filesystem root. Arise warns about recognized guidance files above the repository root. Use only trusted repositories.

OpenCode enforces permissions; prompts do not. On each registry load the adapter generates server configuration: built-in agents are disabled, the default agent denies everything, and each OpenCode-runtime agent `x` becomes `arise-x`. Session rules start with deny-all, add baseline tools, then grant the agent's declared bindings.

| Declaration                                            | Generated OpenCode rules                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| baseline                                               | allow `read`, `glob`, `grep`, `list`, `todowrite`, `todoread`                                                                   |
| `permissions.workspace: write`                         | allow `edit` (covers `edit`, `write`, `patch`); `read` leaves `edit` denied                                                     |
| every agent                                            | deny `question` unless `tools.question: true`, deny `external_directory`, `subagent`, `execute`, `browser` and `generate_image` |
| session/worktree utilities                             | deny session rename/move and worktree create/list/remove by action name; see the removal caveat below                           |
| `permissions.shell`                                    | allow `shell` only for the declared command patterns; prefer narrowly scoped allowlists, not `"*"`                              |
| deprecated tool bindings                               | also allow `shell` for `<command> <args> *`; migrate new definitions to `permissions.shell`, skills and MCPs                    |
| skill bindings                                         | allow `skill` for that skill's generated id; materialize skill text as an OpenCode skill, not in the prompt                     |
| MCP bindings                                           | register `mcp.servers.arise-<id>-<digest>`; grant `<server>_*` and that server's resources to agents that bind it               |
| `runtimeOptions.opencode.tools.webfetch` / `websearch` | allow the matching action                                                                                                       |

In OpenCode 2.3.0, `opencode_worktree_remove` uses the `edit` permission, not an action named after the tool. It can therefore be offered to workspace-write agents despite the adapter's tool-name deny entry. Arise does not create its worktrees through OpenCode's worktree utility. Do not treat the utility restriction as filesystem confinement.

Tool classification lives in `runtime-opencode/policy.ts`; OpenCode 2.3.0 exposes no tool catalog. A test checks that documented tools have classifications. Unlisted tool names seen in session events are logged once; unrecognized actions remain denied by default. Permission questions are rejected and logged automatically, so sessions never wait for a human permission reply.

Two hard policies in the generated configuration cannot be undone by repository configuration: `tool.use` deny on `external_directory:*`, and `plugin.use` deny on `*`. OpenCode evaluates the broader global policies after project policies. Session permissions also apply. Arise grants its generated skills and MCP servers only to agents that bind them, but trusted repository configuration can add agents, skills, MCP servers, commands and instructions.

These controls block repository plugins and OpenCode's external-directory mechanism, not OS access. Allowed shell commands, scripts and MCP processes can access resources outside the worktree. Shell commands inherit the daemon environment; ordinary processes have no scoped API tokens or OS sandbox. `permissions.workspace: read` does not make bound executables read-only. [Quest Doctor](quest-doctor.md) is a deliberately narrower exception: its runtime removes inherited bindings and grants only a short-lived parent-scoped MCP endpoint, without shell or filesystem tools.

Changing the generated configuration needs an OpenCode reload, which interrupts running steps. The adapter therefore applies it only after in-flight runs finish and holds new runs back for the duration; configurations that do not change cause no reload. A session reused by a different agent is switched to that agent and its permissions before the next prompt.

## Automation and notifications

Cron entries schedule a `then` action; manual runs use the same execution path. Watch templates produce persisted instances with parameters, state, cadence and expiration. Instances may run in the background or bind to a quest/session.

Webhook admission applies the entry's configured HMAC, token or provider verification, subscription and payload filters, optional rate limit and delivery-key deduplication. Verification is optional: an entry without `verify` accepts requests without sender authentication. Deduplication requires a delivery identifier in the configured or provider-default header.

Parsers normalize bodies or emit provider events; `then` actions execute through triggers. Delivery history records processing outcomes.

Channels fan notifications out to log, Telegram and configured send scripts. Project channels are scoped to project quests. Channel `events` filters use actual notification kinds such as `quest.completed` and `quest.blocked`.

## HTTP and security

The main loopback listener serves the authenticated API and dashboard. Bearer credentials are generated privately or supplied through `ARISE_API_TOKEN`. Browser login exchanges a short-lived single-use code for a session cookie. Browser-session writes require an allowed Origin; the minimal health route is public.

A separate loopback webhook listener serves only hooks and health. Optional cloudflared tunneling targets that listener, not the API. Secrets stay in the home environment/state, not configuration payloads. See [Setup](setup.md) and [HTTP API](api.md).

The dashboard, CLI, MCP and Telegram use HTTP rather than direct store access. SSE provides CDC changes and live activity; logs and metrics have authenticated endpoints.

## Storage and observability

SQLite stores quests, facts/outputs, state/transitions, sessions, events, jobs, cron/watch state, webhook deliveries and pack metadata. The unused `prs`, `verify_runs` and `messages` tables have been removed by an append-only migration. Before pending migrations on an existing database, startup creates a consistent backup and refuses to migrate if backup fails.

Structured logs include execution identifiers where available. Telemetry provides job, step, agent and script spans plus metrics. Optional OTLP export is configured at user scope; no exporter is enabled by default. The watchdog and doctor expose operational health independently of quest success.
