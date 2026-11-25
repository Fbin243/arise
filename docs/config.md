# Configuration

Configuration is strict YAML: unknown keys are errors. Use scripts for computation, not inline code in YAML. `arise init` creates configuration folders and editor schemas; `arise config validate [path]` validates a file or tree. The generated definitions in `schemas/` and `GET /api/registry/schemas/:concept` are the complete field reference.

## Layers

Definitions resolve by id across bundled defaults, installed packs, user configuration (`~/.arise/`) and project configuration (`<repo>/.arise/`). Project definitions override user definitions. Pack names and precedence are described in [Packs](packs.md). API edits write to user or project files, never bundled assets.

Concept directories include `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`, `channels`, `watchers`, `triggers`, `actions`, `events`, `guardrails` and `runtimes`. Most entries are `<id>.yaml`; skills use `<id>/SKILL.md`. Agent system prompts can be stored in `<id>.md` beside the YAML. Scripts live in `scripts/`.

## Global settings

`configVersion` is optional and defaults to `1`; no other value is accepted. This example uses current keys:

```yaml
configVersion: 1
model: provider/model
routes:
  - pipeline: router
    with:
      pipelines: [code-quest]
      mode: "{{ event.mode }}"
  - else: reject
workspace:
  base: main
  keep: false
limits:
  maxConcurrent: 2
  maxFixLoops: 3
  maxMinutes: 60
  maxCostPerQuestUsd: 5
  maxCostPerDayUsd: 20
  stepTimeoutMin: 90
  stepIdleMin: 30
notify:
  locale: en
modules:
  code:
    plan:
      mode: auto
```

There is no default pipeline: the key `pipeline:` is rejected. `routes` decides which pipeline serves a request that does not name one. `workspace.base` selects the worktree base branch (`auto` uses the repository default); `keep` retains repository-free scratch directories after completion.

Additional top-level keys:

- `agents`: per-id overrides for `name`, `role`, `model`, `description`, `permissions.workspace`, `system`, `enabled`.
- `model`: default model for agents without a file model. Builtin agents do not hardcode a provider or model.
- `guardrails`: default guardrail ids.
- `summarizer.model`: model used for summaries and branch naming, falling back to `model`. Without either, logs are truncated without an LLM and branch naming uses its non-LLM fallback.
- `limits.byLabel.<key>.<value>`: `maxConcurrent` and `maxCostPerDayUsd`.
- `limits.semaphores`: `global` and per-id maps `agent`, `model`, `runtime` for agent-run concurrency.
- `recovery`: retry, restart and watchdog settings; see [Recovery](recovery.md).
- `observability.otlp`: `enabled`, `endpoint`, `serviceName`, `headerEnv` (HTTP header to secret-variable name).
- `llm.providers.<id>`: `baseURL`, `apiKey` (environment variable name) and `pricing` (`input`, `output`: USD per 1M tokens, used to compute run cost) for the `llm` runtime.
- `modules.<id>`: built-in integration settings. Use `GET /api/integrations` for their schemas and state.

Pack declarations and settings also live in `config.yaml`; see [Packs](packs.md).

### Routes

Every request that enters the daemon, whether from the CLI, MCP, the dashboard, a chat integration or a module, becomes a `request.received` event and is resolved to exactly one pipeline, or rejected. Order of precedence:

1. An explicit pipeline (`arise quest --pipeline x`, a request `pipeline`, `/pipelines/:id/run`, a `then` that names one).
2. A channel shorthand: `pipeline: <id>` in `channels/<channel>.yaml` serves requests whose `channel` is that channel.
3. The first matching entry of `routes:`.

```yaml
routes:
  - id: teams-support
    match: { source: "webhook:teams", labels.teamsChannel: "19:abc" }
    pipeline: ticket-triage
    with: { priority: high }
  - id: by-script
    route: scripts/route-ticket.py
  - id: ask-the-router
    pipeline: router
    with: { pipelines: [ticket-triage, docs-review], minConfidence: 0.7, mode: "{{ event.mode }}" }
  - else: reject
```

An entry has either `match` (equality on request fields, dotted paths) or `if` (a CEL expression over `event`, `eventName`, `eventSource`, `eventKey`), at most one of them; an entry with neither matches every request. `pipeline` entries may carry `with`, templated against the event and stored as the quest's `route.with` fact. `route:` runs a script of kind `route` (10 s timeout) that prints `{pipeline, with?, facts?, prompt?}` or nothing for no match; a failing script counts as no match. An optional `filter:` script narrows an entry first. `else: reject` or `else: reply` (with `deliver:` targets, for example `[local]`) may only be last. Without an `else`, or without any routes, an unmatched request is rejected with the list of available pipelines; nothing runs silently.

Request fields visible to `match` and `if`: `source` (`cli`, `mcp`, `http`, `telegram`, `module`, `webhook:<id>`, `cron:<id>`, `watch:<id>`), `text`, `channel`, `repo`, `labels`, `actor`, `pipeline`, `mode` (`interactive` for people, `autonomous` for webhook, cron and watcher starts), `facts`, and `body`, `headers` and `query` when the request was posted to `POST /api/requests` with them. A webhook `then: pipeline.start` does not forward the delivery body: it sends `source: webhook:<id>`, the rendered `prompt` as `text`, and the `facts` and `labels` you set in its `with`, so copy the fields you want to route on into `labels` (see [Microsoft Teams](recipes/teams.md)).

When a project has its own `.arise/config.yaml`, its routes are evaluated before the user's routes; a project `else` replaces the user's. A quest created with a repository uses that repository's merged config, otherwise the user config.

A route that names the `router` pipeline is the LLM tier: the request becomes a normal quest that spawns the chosen pipeline as a child. Each decision is saved on the quest as the fact `route` (`by`: `explicit`, `channel`, `static`, `script` or `llm`; `rule`; `request`) and recorded as a `quest.routed` event; a rejection is recorded as `request.rejected`. Only the daemon's own ingress may emit `request.*` and `quest.routed`.

`pipeline.start` in a `then` or a script `start` entry may omit `pipeline`; it then goes through the routes with the entry's `prompt` as the request text.

#### Testing and observing routes

`arise route test "<text>" [--source cli] [--channel x] [--repo r] [--label k=v] [--pipeline p] [--json]` runs the same resolution as a real request and prints the pipeline, the tier (`by`), the matching route id or rule, the `with` values and a one-line reason, or the rejection with the available pipelines. It exits `1` on a rejection. The dashboard Routes page lists the effective routes and has a Test route form, and `POST /api/routes/test` is the underlying endpoint (see [HTTP API](api.md)). A test creates no quest, emits no event and never calls the LLM router: a route that names the `router` pipeline reports the allowlist it would offer. Route and `filter` scripts do run, so keep them free of side effects, and `route test` shows their failures under `problem`.

Every real resolution increments the metric `arise_routes_total{route,tier,outcome}` (`outcome` is `routed` or `rejected`; a rejection uses `route="none"` and `tier="none"`). A quest's detail shows the decision as `route`, and the dashboard prints it as "Routed by …".

### Builtin router

The `router` pipeline calls `router.route`, then calls the chosen pipeline as a linked child quest. It has no implicit general-purpose fallback; install `examples/packs/general` separately if wanted.

The action accepts `pipelines` (a required nonempty allowlist), `minConfidence` (default `0.7`), `ask` (default `true`), `maxRounds` (default `3`), `mode` (`interactive` or `autonomous`), optional `agent` (default `router`) and `retries` (default `2`). For the bundled pipeline, supply these as the quest's `route.with` fact; explicit action inputs override that fact. Route it from `routes:` with `mode: "{{ event.mode }}"` so webhook, cron and watcher requests cannot ask questions.

The agent replies with `QUESTIONS:` followed by numbered questions or `ROUTE:` followed by JSON containing `pipeline`, `title`, `prompt` and `confidence` between `0` and `1`. Only allowed, enabled pipelines are shown and accepted. Confidence below the threshold asks for clarification; if questions are disabled, autonomous, or exhausted, the quest fails closed instead of dispatching. Child facts preserve origin facts such as `plan.mode` and include `route: {by: llm, confidence: ...}`.

## Agents, tools and runtimes

```yaml
model: anthropic/claude-sonnet-5-5
runtime: opencode
permissions: { workspace: read }
skills: []
mcps: []
system: "Summarize the evidence without editing files."
```

An agent's `model` is optional in the file. Resolution order is config `agents.<id>.model`, agent file `model`, then config `model`. An enabled agent with none fails validation with `agent X needs a model: set model in config.yaml`; doctor reports the same error. Other fields are `id`, `name`, `role`, `description`, `runtimeOptions`, `fallbackModels`, `guardrails`, `deliver`, `aliases` and `enabled`. Workspace access is `read` or `write`; the default is `read`. `runtimeOptions.opencode.tools` maps names to booleans: a tool id from `tools/` enables that tool for the agent, and `webfetch` or `websearch` allow those OpenCode actions.

Tools use `command`, `args`, `env`, `description`, `enabled`. MCP entries use `command`/`args` for a local server or `url` for a remote one, with `env`, `headers`, `description`, `enabled`. ACP runtime files use `protocol: acp`, `command`, `args`, `env`, `capabilities`, `description`, `enabled`. Capabilities are `structuredOutput`, `tools`, `mcp`, `conversation`, `abort`.

### OpenCode permissions

For `runtime: opencode`, OpenCode enforces what an agent may do; none of it is a prompt hint. Rules are generated per agent as `arise-<id>`: deny everything, then allow `read`, `glob`, `grep`, `list` and todo tools, then add only what the agent declares.

| Agent declares                                         | Effect                                                                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `permissions.workspace: read` (default)                | `edit`, `write`, `patch` denied                                                                                                       |
| `permissions.workspace: write`                         | `edit`, `write`, `patch` allowed inside the workspace; `external_directory` stays denied                                              |
| `tools` (arise tools from `tools/`)                    | `shell` allowed only for each tool's `command args *`                                                                                 |
| `skills`                                               | `skill` allowed for those skills only                                                                                                 |
| `mcps`                                                 | each MCP runs as an OpenCode server named `arise-<id>-<digest>`; only agents that bind it may call `<server>_*` or read its resources |
| `runtimeOptions.opencode.tools.webfetch`, `.websearch` | the matching action is allowed                                                                                                        |
| nothing                                                | `subagent`, `execute`, `browser`, `question` and `generate_image` are always denied                                                   |

Repository files (`AGENTS.md`, `opencode.json(c)`, `.opencode/`, `.claude/` skills) are loaded like in regular OpenCode, but `external_directory` access and plugins are denied by policy that repository configuration cannot override.

Step-level `skills`, `tools` and `mcps` extend the agent for that step. Skill bodies and tool lists are no longer appended to the prompt; the `system` text is sent as written. OpenCode permission questions are rejected automatically. Details: [Architecture](architecture.md#opencode-runtime-isolation) and [Setup](setup.md#opencode-runtime).

## Pipelines

```yaml
description: Produce a report, then request approval
steps:
  - id: report
    uses: script
    with: { run: report.py }
    timeout: 5m
    retry: { max: 2, backoff: [10s, 1m] }
  - id: review
    uses: approval
    needs: [report]
    with: { message: "Review {{ steps.report.outputs.summary }}" }
    remind: 30m
```

Pipeline fields: `id`, `description`, `guardrails`, `deliver`, `limits`, `steps`, `on.cancel`, `enabled`. Pipeline limits are `maxLoops`, `maxMinutes`, `maxCostUsd`.

Each step requires `id` and `uses`. Options belong under `with`; other fields are `stage`, `needs`, `when`, `map`, `emit`, `resume`, `timeout`, `idle`, `maxWait`, `remind`, `retry`, `on`. Steps without dependencies can run in parallel. Timing fields use durations such as `30s` or `5m`; global settings retain numeric minute fields.

`on.fail`, `on.revise` and `on.timeout` accept `{ goto, when?, prompt?, checkpoint?, maxLoops?, exhausted? }`. Keep loops bounded. `retry` accepts `max` and a duration or list of durations in `backoff`.

Core actions:

- `agent`: `agent`, `prompt`, optional `checkpoint`, `outputs`, `skills`, `tools`, `mcps`, `model`, `workdir`, `repo`.
- `script`: exactly one of `run` (file) or `shell` (one command line), with optional `args`, `env`, `timeout`, `every`.
- `approval`, `channel.send`: `message`, `kind`, optional `deliver`.
- `facts.set`: `values`.
- `event.emit`: `event`, `payload`, optional `key`.
- `pipeline.start`, `pipeline.call`: `pipeline`, `repo`, `prompt`, `facts`, `labels`; call also accepts `result`. `pipeline` is optional for `pipeline.start`; without it the request goes through `routes:`.
- `cron.run`: `cron`.
- `wait`: scoped event triggers and an optional watcher, below.

Built-in integrations add namespaced actions. File-declared actions live in `actions/`; inspect their schemas before supplying `with`.

## Flow control

`pipeline.call` waits for a child quest and exposes `questId`, `steps` and `result` outputs. Children and waiting state survive daemon restarts. Stopping or redoing the caller stops its active children.

`map: { over: steps.topics.outputs.items, as: item, maxParallel: 4 }` fans a step out over a list. `on.cancel` contains compensation steps (`id`, `uses`, `with`, optional `timeout`) run after cancellation. `maxWait` bounds waits, calls and mapped work.

```yaml
steps:
  - id: ready
    uses: wait
    maxWait: 1h
    with:
      triggers:
        - when: custom.ready
          match: { state: ready }
          then: { uses: wait.resolve, with: { outcome: success } }
```

`wait.resolve` is only available inside a wait's bound trigger and accepts `success` or `fail`. An optional `watch: { uses, with, every }` polls through a registered watcher. Wait bindings are durable and scoped to one waiting attempt.

## Expressions and templates

Conditions (`when`, trigger `if`) use a restricted CEL subset: field reads, literals, comparisons, `in`, `&&`, `||`, `!`, `has(field.path)`. No arbitrary calls or arithmetic. Allowed roots are `event`, `eventName`, `eventSource`, `eventKey`, `quest`, `facts`, `labels`, `steps`, `input`; availability depends on the execution surface. Use bracket access for hyphenated names in expressions.

Templates use `{{ path }}`; `{{ primary | fallback }}` selects the first nonempty value. A whole-value template preserves arrays and objects in `with`. Quest templates expose facts, `facts.<key>`, `steps.<id>.outputs.<field>`, `quest.id`, `quest.title`, `quest.prompt`, `quest.ref`, `quest.pipeline`, plus repository integration values such as `quest.branch` and `repo.diff`.

`match` keys are dotted paths relative to the event payload, not expressions. Templates and expressions read payload fields through `event.<field>`; metadata uses the separate roots `eventName`, `eventSource`, `eventKey`.

## Automation

Cron uses `schedule`, `timezone`, `catchUp`, `concurrency: skip|parallel`, `then: { uses, with }`, `deliver`, `enabled`. Optional `params`, `instances`, `expires` turn a script cron entry into a watch template. Channels use `send`, optional `receive`, `args`, `env`, `defaults`, `timeout`, `events`, `enabled`, and optional `pipeline`: requests that arrive with that `channel` go to the named pipeline before `routes:` is consulted (an enabled pipeline is required; a missing one is a validation problem).

Triggers require `when` (event name or list) and `then`. Optional fields: `match` or `if` (mutually exclusive), `filter` (script), `dedupeKey`, `debounce`, `rateLimit`, `concurrency`, `description`, `enabled`.

Webhook fields: `verify`, `parser`, `deliveryHeader`, `events`, `eventHeader`, `match`, `coalesce`, `rateLimit`, `prompt`, `then` (array), `deliver`, `deliverOnly`, `description`, `enabled`. Verification is one of:

```yaml
verify:
  hmac-sha256:
    secret: HOOK_SECRET
    header: x-signature
    prefix: "sha256="
```

Alternatively use `token: { secret: HOOK_SECRET, header: x-token }` or `provider: github.hooks` with an optional `secret` variable name. `coalesce` takes `key`, `window`, optional `maxWait`; `rateLimit` is a rate such as `60/m`.

Webhook event payloads are `{ body, headers, query?, repo }`, with lowercase headers. Match `body.action` or `headers.x-github-event`; render `{{ event.body.issue.title }}` or `{{ event.repo }}`. Each `then` entry takes `uses`, `with`, optional `when` and `match`. See [Scripts](scripts.md) for executable contracts and examples.
