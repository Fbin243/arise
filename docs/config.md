# Configuration

Use this reference to configure settings, agents, pipelines and automation. Start with [Setup](setup.md) for installation and model selection, or [Scripts](scripts.md) to write an executable extension.

Configuration is strict YAML: unknown keys are errors. Use scripts for computation, not inline code in YAML. `arise init` creates configuration folders and editor schemas; `arise config validate [path]` validates a file or tree, but does not show whether it is live. API edits reload configuration.

### Automatic registry reload

By default, the daemon watches configuration inputs under `ARISE_HOME` and every known repository's `.arise/` directory, including repositories added after startup. It watches `config.yaml` (including extension settings), registry YAML, agent Markdown alongside agent YAML, `skills/<id>/SKILL.md`, cron definitions, `packs.lock` and installed pack manifests. It does not recursively watch repositories or reload on unrelated files.

Creates, edits, deletes and atomic saves are batched after 250 ms of quiet, with a one-second cap during sustained writes. A lightweight directory metadata check also picks up missed notifications for created or replaced configuration directories. Maintenance defers batches until the daemon resumes.

If a candidate has a file-loading, YAML or schema error, the daemon keeps the entire last-known-good live registry. Correct the reported files and save again to retry. Semantic diagnostics are still reported. An in-flight pipeline run keeps its already captured steps; reload does not rewrite quest state.

Each attempt is logged with the changed paths, problem count and whether it applied. The `arise.config.reloaded` bus event has source `disk` and payload fields `source`, `files`, `problems` and `applied`. Home paths are relative to `ARISE_HOME`; project paths begin with `<repo-id>/.arise/`.

The dashboard uses `/api/events` notices to refresh affected configuration, registry, cron and extension views. Invalid files remain available in raw editors while the daemon retains its last-known-good runtime. Automatic refresh does not replace an active edit: newer values wait while an editor is focused, has unsaved changes or is saving, and load on their own once you leave the field, save, or close the editor. After a save conflict, **Reload from disk** asks before discarding the draft. While disconnected from the event stream, visible settings views check every 45 seconds; remote pack update checks remain manual.

To disable automatic reloads, set `registry.autoReload: false` in `ARISE_HOME/config.yaml`. Changing this setting in either direction requires a daemon restart.

The generated definitions in `schemas/` and `GET /api/registry/schemas/:concept` describe authoring fields and action options. Runtime defaults, permissions and side effects also depend on the execution surface, as described below. Resolved API values can use numeric timing fields rather than YAML durations.

## Layers

Definitions resolve by id across bundled defaults, installed packs, user configuration (`$ARISE_HOME`, default `~/.arise/`) and project configuration (`<repo>/.arise/`). Project definitions override user definitions. Pack names and precedence are described in [Packs](packs.md#resolution-and-configuration). API edits write user or project overrides, never bundled or installed pack files.

Global `config.yaml` settings merge recursively by object key, with project values overriding user values; ordinary arrays replace rather than append. Each layer is validated before merging. Routes have a separate [merge rule](#routes).

Concept directories include `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`, `channels`, `watchers`, `triggers`, `actions`, `events` and `guardrails`. Most entries are `<id>.yaml`; skills use `<id>/SKILL.md`. Agent system prompts can be stored in `<id>.md` beside the YAML. Scripts live in `scripts/`.

## Global settings

`configVersion` is optional and defaults to `1`; no other value is accepted. In this example, workspace, limit and locale values are defaults. Replace `provider/model` with an available model; the routes and module settings are examples, not universal defaults:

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

There is no default model or pipeline: top-level `pipeline:` is rejected, and omitted `routes` defaults to `[]`. A new config created by `init` contains starter routes over enabled pipelines; init does not overwrite an existing config. `workspace.base` selects the worktree base branch (`auto` uses the repository default); `keep` retains repository-free scratch directories after completion.

Additional top-level keys:

- `agents`: per-id overrides for `name`, `role`, `model`, `description`, `permissions.workspace`, `system`, `enabled`.
- `model`: default model for agents without a file model. Builtin agents do not hardcode a provider or model.
- `guardrails`: default guardrail ids; defaults to `[]`. Unknown ids are reported when the registry loads.
- `summarizer.model`: model used for summaries and branch naming, falling back to `model`. Without either, logs are truncated without an LLM and branch naming uses its non-LLM fallback.
- `limits.byLabel.<key>.<value>`: optional positive `maxConcurrent` and `maxCostPerDayUsd`; no label limits by default.
- `limits.semaphores`: optional positive `global` and per-id maps `agent`, `model`, `runtime` for agent-run concurrency. Maps default to `{}`; no global semaphore limit is set by default.
- `contextLimits`: daemon-wide [OpenCode context limits](#opencode-context-limits).
- `recovery`: retry, restart and watchdog settings; see [Recovery](recovery.md).
- `observability.otlp`: `enabled` (default `false`), optional `endpoint`, `serviceName` (default `arise`), `headerEnv` (HTTP header to secret-variable name, default `{}`). Restart after exporter changes.
- `modules.<id>`: built-in integration settings, default `{}`. `GET /api/integrations` reports state, contributions and problems, not configuration schemas. Bundled pack details expose their `configSchema` through `GET /api/packs/:owner/:name`.

`agents` defaults to `{}`; `summarizer.model` is unset. Cost limits depend on reported or estimated usage costs, not provider-side spending restrictions. Messages without usage and without a reported cost are excluded.

Pack declarations and settings also live in `config.yaml`; see [Packs](packs.md). Use pack settings commands or endpoints for API edits to `packs`, not the general config PUT endpoint.

### OpenCode context limits

Set `contextLimits` in `$ARISE_HOME/config.yaml`. Project configuration does not override it. These limits configure Dynamic Context Pruning (DCP) for Arise-owned OpenCode servers, including managed account workers. They do not modify personal OpenCode servers or change a model's context window.

```yaml
contextLimits:
  default: { min: 60000, max: 100000 }
  byModel:
    anthropic/claude-sonnet-4-5: { min: "50%", max: "80%" }
    openai/gpt-5: 80000
```

Use positive integer token counts or quoted whole percentages (`"1%"` to `"100%"`) of the model's context window. A single value sets both bounds. For a pair, use the same unit for both bounds and set `min` no higher than `max`. Models without an exact `provider/model` override inherit the default pair. If `default` is omitted, both bounds are 100,000 tokens; remove `contextLimits` to restore that default and clear all model overrides.

Restart the Arise daemon to apply changes. DCP 3.2.1 reads its settings during plugin setup and keeps them for its hooks, so saving YAML or reloading registries is not enough. Arise stops the owned server through its normal shutdown path and writes the settings before launching the replacement.

In the owned runtime's configuration directory (`$ARISE_HOME/runtime/opencode/config` for the main server), Arise creates `dcp.json` if neither DCP file exists. It updates an existing `dcp.json` only if it matches the complete legacy Arise defaults (regardless of formatting and key order) or the fingerprint of the last Arise-generated file. Arise preserves `dcp.jsonc` and skips generation when it is present. It also preserves malformed JSON and edits to `dcp.json` that match neither the legacy defaults nor the fingerprint, even if the only edit to a fingerprinted file is formatting. To let YAML manage the limits again, back up and move your custom DCP files out of the owned configuration directory, then restart. Arise does not change DCP's own precedence for repository `.opencode/dcp.json(c)` files.

If generation is interrupted, the next start can recover ownership and apply the current YAML limits. Recovery verifies both the file identity and its exact contents before treating an interrupted update as Arise-owned.

### Routes

New work from the CLI, MCP, dashboard, a chat integration or a module passes through request ingress. The daemon resolves it to one pipeline or rejects it, recording `request.received` and the decision. Order of precedence:

1. An explicit pipeline (`arise quest --pipeline x`, a request `pipeline`, `/pipelines/:id/run`, a `then` that names one).
2. A channel shorthand (deprecated): `pipeline: <id>` in `channels/<channel>.yaml` serves requests whose `channel` is that channel. Use a route at the top of `routes` instead: `{ id: <channel>, match: { channel: <channel> }, pipeline: <id> }`. The recorded `by` becomes `static` instead of `channel`.
3. The first matching entry of `routes:`.

This example requires the named pipelines to be enabled and the named scripts to exist:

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

- An entry may have `match` (equality on request fields, dotted paths) or `if` (a CEL expression over `event`, `eventName`, `eventSource`, `eventKey`), not both. Neither means match every request.
- Choose exactly one of `pipeline` or `route`. Static `pipeline` entries accept templated `with`, default `{}`, stored as the quest's `route.with` fact. `route` runs a [route script](scripts.md#route-scripts) with a 10-second deadline.
- Optional `id` values must be unique. Entries without an id use their zero-based index as the rule name.
- Optional `filter` runs after the condition matches and before selection. It can drop an entry or replace the payload used for rendering `with` and running its route script. It does not by itself replace the final quest's prompt, labels or origin facts.
- `else: reject` or `else: reply` may only be last. Reply requires nonempty `deliver` targets, such as `[local]`. Without a matching route, the request is rejected with available pipelines, even when no terminal entry exists.

Route scripts return `{pipeline, with?, facts?, prompt?}`. `with` and `facts` default to `{}`; `prompt` defaults to the request text. Script facts override matching origin keys, then daemon-generated `route` and `route.with` metadata take precedence. Silence or `{ignore: true}` means no match. Script failures continue to later entries with diagnostics; selecting an unknown or disabled pipeline rejects immediately rather than trying a fallback. Script errors also suppress a terminal `else: reply` delivery.

Request fields visible to `match` and `if`:

- Required `source` and `text`. Source is a nonempty sender name; common values include `cli`, `mcp`, `http`, `telegram`, `module`, `webhook:<id>`, `cron:<id>` and `watch:<id>`.
- Optional `channel`, `repo`, `labels` (string map), `actor`, `pipeline`, `facts`, `body`, `headers` and `query` (string maps).
- `mode`: `interactive` or `autonomous`. When omitted, sources starting `webhook:`, `cron:` or `watch:` default to autonomous; other sources default to interactive. An explicit mode overrides this default.

A webhook `then: pipeline.start` does not forward the delivery body or headers. It sends the rendered `prompt` as `text`, its `facts` and `labels`, and `source: webhook:<id>`. Copy fields you need for routing into labels or facts; see [Microsoft Teams](recipes/teams.md).

When a project has its own `.arise/config.yaml`, its routes are evaluated before the user's routes; a project `else` replaces the user's. A quest created with a repository uses that repository's merged config, otherwise the user config.

A route that names the `router` pipeline creates a normal quest that selects and calls a child pipeline. Ingress decisions are saved as the `route` fact (`by`: `explicit`, `channel`, `static` or `script`; `rule`; request event id in `request`) and recorded as `quest.routed`; rejections record `request.rejected`. The router's child facts also describe its LLM decision, with `by: llm` and confidence. Only the daemon's own ingress may emit `request.*` and `quest.routed`.

`pipeline.start` in a `then` or a script `start` entry may omit `pipeline`; it then goes through the routes with the entry's `prompt` as the request text.

#### Testing and observing routes

`arise route test "<text>" [--source cli] [--channel x] [--repo r] [--label k=v] [--pipeline p] [--json]` prints the selected pipeline, tier (`by`), matching rule, `with` values and reason, or the rejection with available pipelines. It exits `1` on rejection. The dashboard Routes page lists effective routes and provides a Test route form backed by `POST /api/routes/test`.

A preview creates no quest or routing events, does not increment route-resolution metrics and never runs the LLM router. For a router route it reports the allowlist. **Route and filter scripts still execute with daemon privileges and can have side effects.** Keep them side-effect-free if you want a safe preview. JSON previews expose failures in `problems`; default CLI text prints each with a `problem:` prefix. See [HTTP API](api.md#repositories-and-quests).

Every real resolution increments the metric `arise_routes_total{route,tier,outcome}` (`outcome` is `routed` or `rejected`; a rejection uses `route="none"` and `tier="none"`). A quest's detail shows the decision as `route`, and the dashboard prints it as "Routed by …".

### Builtin router

The `router` pipeline calls `router.route`, then calls the chosen pipeline as a linked child quest. It has no implicit general-purpose fallback; install `examples/packs/general` separately if wanted.

The action accepts `pipelines` (a required nonempty allowlist), `minConfidence` (default `0.7`), `ask` (default `true`), `maxRounds` (default `3`), `mode` (`interactive` by default, or `autonomous`), optional `agent` (default `router`) and `retries` (default `2`). For the bundled pipeline, supply these through `routes[].with`, saved as the quest's `route.with` fact; explicit action inputs override that fact. Pass `mode: "{{ event.mode }}"` so autonomous requests cannot ask questions.

The agent replies with `QUESTIONS:` followed by numbered questions or `ROUTE:` followed by JSON containing `pipeline`, `title`, `prompt` and `confidence` between `0` and `1`. Only allowed, enabled pipelines are shown and accepted. Confidence below the threshold asks for clarification; if questions are disabled, autonomous, or exhausted, the quest fails closed instead of dispatching. Child facts preserve origin facts such as `plan.mode` and include `route: {by: llm, confidence: ...}`.

## Agents, tools and runtimes

An agent file can inherit the global model:

```yaml
runtime: opencode
permissions: { workspace: read }
skills: []
mcps: []
system: "Summarize the evidence without editing files."
```

An agent's `model` is optional in the file. Resolution order is config `agents.<id>.model`, agent file `model`, then config `model`. An enabled agent with none fails validation with `agent X needs a model: set model in config.yaml`; doctor reports the same error. Other fields are `id`, `name`, `role`, `description`, `runtimeOptions`, `fallbackModels`, `guardrails`, `deliver`, `aliases`, `avatar` and `enabled`. `avatar` holds an `animal` and a `color` name; the dashboard picks a random pair when it creates an agent and derives any missing part from the id. Runtime defaults to `opencode`; workspace access defaults to `read` and may be `write`; `permissions.shell` is a list of allowed shell command patterns and defaults to `[]`.

Agent `runtimeOptions.opencode.tools` maps names to booleans: a tool id from `tools/` enables that tool, and `webfetch` or `websearch` enables the corresponding OpenCode action. Unknown ids, and ids of disabled tools, are reported as warnings. There is no top-level agent `tools` list. A pipeline's agent action instead uses `with.tools: [id]`, `with.skills` and `with.mcps` to extend bindings for one step.

Tools (`tools/`) are deprecated in favour of `permissions.shell`; each enabled tool produces one registry warning with the equivalent pattern and keeps working. A tool whose `args` contain `{{...}}` placeholders has no literal equivalent, so drop the placeholder when migrating. Tools use `command`, `args`, `env`, `description`, `enabled`. Args are literal and placeholders are rejected; the rule is `command args *`. MCP entries use `command`/`args` for a local server or `url` for a remote one, with `env`, `headers`, `description`, `enabled`.

OpenCode is the only installed runtime. Other runtime ids fail registry validation. The generic SDK runtime interface remains available for future adapter implementations; there is no executable-runtime registry.

### OpenCode permissions

For `runtime: opencode`, OpenCode enforces what an agent may do; none of it is a prompt hint. Rules are generated per agent as `arise-<id>`: deny everything, then allow `read`, `glob`, `grep`, `list`, todo tools and `compress`, then add only what the agent declares. The `read` tool denies `*.env` and `*.env.*` files, except `*.env.example`. The legacy `runtimeOptions.opencode.tools["*"]: false` also suppresses those default grants unless individually enabled. `"*": true` does not grant additional actions. Skill and MCP access can be denied with tool toggles, but enabled access still requires the corresponding bindings.

| Agent declares                                         | Effect                                                                                                                                       |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `permissions.workspace: read` (default)                | `edit`, `write`, `patch` denied                                                                                                              |
| `permissions.workspace: write`                         | `edit`, `write`, `patch` allowed inside the workspace; `external_directory` stays denied                                                     |
| `permissions.shell: ["<prefix> *", ...]`               | `shell` allowed for exactly those patterns; a pattern is used as written, no `*` is added                                                    |
| `runtimeOptions.opencode.tools.<id>: true`             | Binds a tool from `tools/`; `shell` allowed only for its `command args *` prefix                                                             |
| `skills`                                               | `skill` allowed for those skills only                                                                                                        |
| `mcps`                                                 | each MCP runs as an OpenCode server named `arise-<id>-<digest>`; only agents that bind it may call `<server>_*` or read its resources        |
| `runtimeOptions.opencode.tools.webfetch`, `.websearch` | the matching action is allowed                                                                                                               |
| `runtimeOptions.opencode.tools.question: true`         | the agent may ask the requester questions mid-run, at most `runtimeOptions.opencode.maxQuestions` (default `10`); never in autonomous quests |
| nothing                                                | `subagent`, `execute`, `browser` and `generate_image` are always denied, and so is `question` unless opted in                                |

Generated policy also denies session rename/move and worktree create/list/remove by action name. In previously tested OpenCode 2.3.0, worktree removal uses the `edit` permission instead, so it can still be offered to workspace-write agents. This historical observation does not establish acceptance against the runtime pinned by the current client dependency; do not assume filesystem confinement.

Generated MCP server names use hyphens instead of underscores, which separate the server and tool names in an action. Explicit deny toggles written against legacy names still block the matching actions for bound servers.

`permissions.shell` replaces `tools/` for allowlisting commands. A tool `{command: bun, args: [run, lint]}` becomes `permissions.shell: ["bun run lint *"]`. Patterns are OpenCode prefix patterns, not a sandbox: the allowed command can still write files, use the network and read the environment, and arguments after `*` are not checked. How OpenCode treats chained commands (`;`, `&&`, `|`, `$(...)`) under a prefix pattern is unverified, so registry warnings flag patterns containing them. Avoid broad patterns such as `bash *`, `sh *`, `python *` or `node *`, which run arbitrary code. `runtimeOptions.opencode.tools.shell: false` still denies all shell, and `true` makes every pattern redundant.

These are OpenCode tool permissions, **not an OS sandbox**: a declared shell command or MCP process can write files or access the network even when workspace access is `read`. Denying `external_directory` does not confine every subprocess to the worktree.

Repository files (`AGENTS.md`, `opencode.json(c)`, `.opencode/`, `.claude/` skills) are loaded like in regular OpenCode, but `external_directory` access and plugins are denied by policy that repository configuration cannot override.

Step-level `with.skills`, `with.tools` and `with.mcps` extend the agent for that step. Skills are exposed through the skill tool, not appended to the prompt; the `system` text is sent as written. OpenCode permission questions are rejected automatically. Details: [Architecture](architecture.md#opencode-runtime-isolation) and [Setup](setup.md#opencode-runtime).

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

- `agent`: `agent`, `prompt`, optional `checkpoint`, `session`, `outputs`, `skills`, `tools`, `mcps`, `model`, `workdir`, `repo`. Each agent keeps one conversation per quest: later steps, loops, retries and resumes of the same agent continue it, and agents with workspace write share the quest session. `session: new` starts a fresh conversation that is not reused; `session: <name>` shares a named conversation between the steps that use that name. The session id is saved as soon as the runtime reports it, so a paused or interrupted step resumes the same conversation.
- `script`: exactly one of `run` (file) or `shell` (one command line). File execution accepts `args`, `env`, `timeout`, `every`; shell execution has a [different I/O and timeout contract](scripts.md#shell-commands).
- `approval`: `message`, `kind`, optional `deliver` and `preview`. `preview` is templated Markdown shown below the message in the dashboard while a decision is pending. Use Markdown image syntax with `data:image/png;base64,...` to show a small screenshot inline without hosting it. The dashboard preview ignores other image sources. The rendered preview is omitted above 750,000 UTF-8 bytes and is not sent in approval notifications. If a script produces the preview, its output is stored as quest data; include only images safe to keep with that quest.
- `channel.send`: `message`, `kind`, optional `deliver`.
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

`steps.<id>.outputs.file` is reserved for engine-owned output metadata in templates. It takes precedence over an action output named `file`, without altering validated action outputs or their stored snapshots. It is an absolute path to the current step's immutable UTF-8 output file, or empty when no file is recorded. Detail longer than 4,000 JavaScript string characters spills under `<daemon-home>/quests/<quest-id>/outputs/`; the persisted summary is at most 4,000 characters including `... (truncated, N chars)`. Short results, reset, rerun and new execution clear the current reference, but previously issued files remain available across restart, resume and workspace removal. Storage failures fail explicitly rather than saving an unrecoverable summary. Existing `plan.text` and `step_outputs` storage are unchanged.

Failure, timeout and revision routing prompts receive lossless `{{ detail }}` for compatibility, including conditional reroutes. To avoid embedding long text, explicitly use `{{ steps.<id>.outputs.file }}` instead. Templates capture references before resetting dependent steps. File access requires the daemon home's permissions; `{{ detail }}` does not depend on external file access.

`match` keys are dotted paths relative to the event payload, not expressions. Templates and expressions read payload fields through `event.<field>`; metadata uses the separate roots `eventName`, `eventSource`, `eventKey`.

## Automation

Cron uses `schedule`, `timezone`, `catchUp`, `concurrency: skip|parallel`, `then: { uses, with }`, `deliver`, `enabled`. Omitted timezone uses daemon-local time for wall-clock schedules; set an explicit IANA zone such as `UTC` for predictable scheduling. Defaults are `catchUp: false`, `concurrency: skip`, `deliver: [local]`, `enabled: true`. Omit schedule for manual-only jobs. Optional `params`, `instances`, `expires` turn a script cron entry into a watch template.

Channels use `send`, `args`, `env`, `defaults`, `timeout`, `events`, `enabled`, and the deprecated `pipeline` shorthand: requests with that channel go to its enabled pipeline before routes. Prefer a `match: { channel }` route. Channel timeout defaults to `30s`; empty events accepts all notification kinds. `receive` is deprecated and ignored; it is reported as a warning. Receive requests with a webhook and routes instead.

Triggers require `when` (event name or list) and `then`. Optional fields: `match` or `if` (mutually exclusive), `filter` (script), `dedupeKey`, `debounce`, `rateLimit`, `concurrency`, `description`, `enabled`.

Webhook fields: `verify`, `parser`, `deliveryHeader`, `events`, `eventHeader`, `match`, `coalesce`, `rateLimit`, `prompt`, `then` (array), `deliver`, `deliverOnly`, `description`, `enabled`. Verification is one of:

```yaml
verify:
  hmac-sha256:
    secret: HOOK_SECRET
    header: x-signature
    prefix: "sha256="
```

Alternatively use `token: { secret: HOOK_SECRET, header: x-token }` or `provider: github.hooks` with an optional `secret` variable name. **Omitting verify leaves ingress unauthenticated.** Configure verification before exposing a hook. `coalesce` takes `key`, `window`, optional `maxWait`; `rateLimit` is a rate such as `60/m`.

Webhook event payloads are `{ body, headers, query?, repo }`, with lowercase headers. Match `body.action` or `headers.x-github-event`; render `{{ event.body.issue.title }}` or `{{ event.repo }}`. Each `then` entry takes `uses`, `with`, optional `when` and `match`. See [Scripts](scripts.md) for executable contracts and examples.
