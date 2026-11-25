# Configuration

YAML is configuration: declarations and wiring. Values computed from data belong in a script (or in a TypeScript built-in / pack). Expressions are allowed only on `if`, `when` and `until`. Templates are dotted-path lookups with `|` fallbacks.

`arise config validate [path]` and `POST /api/registry/validate` report the same positional errors (`file:line:col: path message`). `bun run config:schema` writes JSON Schema for editors; `arise init` adds `# yaml-language-server: $schema=…` modelines and copies those schemas next to the config tree. Pack YAML (`arise pack init` output and `examples/packs`) carries no modeline: a relative `$schema` path cannot resolve for an installed or standalone pack, so editor schemas apply only inside a home or project config tree written by `arise init`.

## Boundary

| YAML may                                                                                                 | YAML may not (use a script)                                  |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `id`, `description`, `enabled`, `labels`                                                                 | Loops, variables, assignment                                 |
| References to other ids: `agent`, `pipeline`, `uses`, `runtime`, `channel`                               | String concat, slicing, regex extract, arithmetic            |
| JSON Schema subsets for `params` / `with` / `outputs`                                                    | Payload transforms, complex dedupe keys                      |
| Durations and limits: `every`, `schedule`, `timeout`, `rateLimit`, `debounce`, `concurrency`, `maxLoops` | Keeping state, comparing with the last run, change detection |
| Script paths: `run:`, `parser:`, `filter:`                                                               | HTTP, pagination, OAuth                                      |
| Env and secret **names** (never values)                                                                  | Value-producing expressions (ternary, functions)             |
| Templates: `{{ event.customer }}`, `{{ steps.plan.outputs.text }}`, `{{ a \| b }}`                       | Inline code (`run: \|` blocks, shebangs)                     |
| `match:` equality on fields                                                                              |                                                              |
| One boolean expression on `if` / `when` / `until` (field reads only)                                     |                                                              |
| Standard signatures: `verify: { hmac-sha256: … }`                                                        | Custom signatures (parser script or pack parser)             |

## Conventions

- The directory is the kind; the file name is the id. Files have no `kind:` / `apiVersion:` header. `id` is optional; if present it must match the file name.
- `configVersion` is optional in `config.yaml`: omitted means 1, and any value other than 1 is rejected. Pack manifests declare compatibility with `arise: ">=1.0 <2"`.
- Agent definitions live in `agents/`; notification scripts live in `channels/`. Directory aliases are not supported.
- Keys are camelCase. Script paths are relative to the `.arise/` root, `~/.arise/`, or a pack root.
- Every object is strict: unknown keys are rejected so logic cannot sneak in through ad-hoc fields.
- Expression fields: `if`, `when`, `until`. Template fields: values inside `with:`, `prompt`, `facts`, `labels` and `message` (plus `dedupeKey`, coalesce `key`, loop `checkpoint` / `exhausted`).
- `run`, `parser`, `filter` and `send` are paths to files, never multi-line strings or shebangs.

## Concepts

Six extension points exist: Watcher, Webhook, Action, Runtime, Guardrail, Channel. Agents, pipelines, triggers, cron, event schemas, MCP and skills are configuration, not a seventh extension point.

**Agent** (`agents/reviewer.yaml`, prompt in `agents/reviewer.md`):

```yaml
description: Review code changes
runtime: opencode
model: anthropic/claude-sonnet-5-5
fallbackModels: [openai/gpt-5]
permissions: { workspace: read }
skills: [code-review]
mcps: [github]
runtimeOptions:
  opencode: { tools: { bash: false } }
```

**Pipeline** (`pipelines/release.yaml`):

```yaml
description: Ship a new version
limits: { maxLoops: 3, maxMinutes: 120, maxCostUsd: 5 }
steps:
  - id: plan
    uses: agent
    with: { agent: planner, prompt: "{{ quest.prompt }}" }
  - id: build
    needs: [plan]
    uses: script
    with: { run: scripts/build.sh }
    timeout: 20m
    retry: { max: 2, backoff: 30s }
  - id: review
    needs: [build]
    uses: agent
    with: { agent: reviewer }
    on: { revise: { goto: plan } }
  - id: approve
    needs: [review]
    when: "labels.env == 'prod'"
    uses: approval
    with: { channel: slack, message: "Approve {{ quest.title }}?" }
```

**File-declared action** (`actions/acme.seo-score.yaml`):

```yaml
description: Score SEO for a URL
run: scripts/seo-score.py
with:
  type: object
  required: [url]
  properties: { url: { type: string } }
outputs:
  type: object
  properties: { score: { type: number }, issues: { type: array } }
timeout: 2m
parallelSafe: true
permissions: { network: [pagespeedonline.googleapis.com] }
```

`with` and `outputs` are JSON Schema, checked with Ajv at load (schema itself) and at run (values).

**Trigger** (`triggers/vip-ticket.yaml`):

```yaml
when: [zendesk.ticket.created]
if: "event.priority == 'urgent' && 'vip' in event.tags"
filter: scripts/skip-duplicates.py
dedupeKey: "{{ event.id }}"
debounce: 30s
rateLimit: 20/min
concurrency: 2
then:
  uses: pipeline.start
  with: { pipeline: ticket-triage, facts: { ticket: "{{ event.id }}" }, labels: { team: support } }
```

**Cron** (`cron/daily-digest.yaml`):

```yaml
schedule: "0 8 * * 1-5"
timezone: Asia/Ho_Chi_Minh
catchUp: false
concurrency: skip
then:
  uses: pipeline.start
  with: { pipeline: digest }
```

**Webhook** (`webhooks/stripe.yaml`):

```yaml
verify: { hmac-sha256: { secret: STRIPE_WEBHOOK_SECRET, header: Stripe-Signature } }
parser: scripts/stripe.py
coalesce: { key: "{{ event.body.data.object.customer }}", window: 60s }
rateLimit: 120/min
then:
  - when: stripe.payment.failed
    uses: pipeline.start
    with: { pipeline: dunning, facts: { customer: "{{ event.customer }}" } }
```

A parser script reads stdin `{ webhook: { id }, headers, raw, body }` (plus `protocol` and `kind`) and returns `{ body?, events?: [{ name, key, payload }], notify?, repo?, ignore? }`. A pack may ship a named SDK parser, for example `parser: github.hooks`.

**Watcher** (`watchers/acme.http-status.yaml`):

```yaml
description: Emit when a URL status code changes
run: scripts/http-status.py
params:
  type: object
  required: [url]
  properties: { url: { type: string } }
every: 1m
expires: 7d
emits: [acme.http.status-changed]
```

The script reads `{ params, state }` and returns `{ events, state }`. Comparison with the previous run lives in the script.

**Channel** (`channels/slack.yaml`):

```yaml
send: scripts/slack-send.py
receive: webhooks/slack-actions
env: [SLACK_BOT_TOKEN]
defaults: { channel: "#ops" }
```

**Runtime** (`runtimes/my-agent.yaml`):

```yaml
protocol: acp
command: my-agent
args: [--acp]
env: [MY_AGENT_KEY]
```

**Guardrail** (`guardrails/redact-pii.yaml`):

```yaml
on: [beforeAgent]
run: scripts/redact.py
appliesTo: { labels: { team: support } }
```

The script may return `allow`, `block` (with a reason), `modify` (new input) or `retry`.

**Event schema** (`events/zendesk.ticket.created.yaml`): JSON Schema of the payload plus `key`, a dotted path used as the idempotency field (for example `id`). The file name is the event name. The bus accepts a declared event only when the payload satisfies the schema, and an event with no declaration and no `custom.` prefix is rejected. Layers resolve builtin, module, user, project (later wins), and the schema applied is the producer's: an emit from a quest, a step script, a Trigger/Cron/Webhook `then` or a watch bound to a project uses that project's effective declaration, so a project file overrides a user file of the same name for its own emits and never affects another project. An emit with no project (a base-level webhook, cron or watch, or an integration) uses the base declaration (builtin, module, user); a name declared only by projects is accepted when every project declares the same schema, and is rejected with a message naming the projects when they differ (declare it once in the user layer, or emit it from a project quest). A `custom.*` event is free unless a file declares it, in which case the schema applies. Events declared by a module keep their own schema and take precedence. `quest.`, `arise.`, `hook.`, `cron.` and `watch.` events are the kernel's and are never validated. An invalid event file is reported by `arise validate` and ignored at runtime.

**MCP** (`mcps/github.yaml`) and **Skill** (`skills/<id>/SKILL.md`) keep their current shapes.

A `then: { uses: pipeline.start }` of a Trigger, Cron job, Webhook or Watcher starts a quest without a repository unless `repo` is given (or the source belongs to a repository); `labels` are applied.

## Worked examples

Three complete configurations with no repository live as packs in `examples/packs/`, each with an end-to-end test that uses a fake runtime and local HTTP stand-ins: `support-triage` (webhook, Trigger, `runtime: llm` with typed `outputs`, `when`, `approval` on a Slack-like Channel, agent-attached `beforeAgent` PII guardrail), `data-report` (Cron, file-declared Python action, `map`, summarising agent, email Channel) and `research` (Watcher, `pipeline.call` with `map`, model semaphore, ACP runtime, Trigger on `quest.completed`). See [Packs](packs.md) for installation, namespaced references and per-pack configuration. All three standalone examples and their regression suites have moved to packs and `tests/packs-*.test.ts`.

## Moving logic out of YAML

| Unsupported key                          | Goes where                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| Agent step `verdict` (regex over output) | Typed `outputs` on the agent step; route with `on.revise.when`                 |
| `with.onlyOnLoop` and `skipped:` strings | `when:` (one boolean expression, often `input.given == true`)                  |
| Webhook `transform` / `payloadMap`       | `parser:` script; `with:` only looks up paths                                  |
| Wait `until` / `failOn`                  | Scoped Trigger calling `wait.resolve` with `success` / `fail`                  |
| Wait `react`                             | Scoped Trigger, an explicit repair step and bounded `on.fail { goto }` routing |
| `{{diff}}`                               | Output of action `repo.diff` (`{{ steps.<id>.outputs.diff }}`)                 |

All layers use the current strict schema, with or without `configVersion: 1`. Unsupported keys are errors; update configuration manually using the replacements above.

### Waiting with a scoped Trigger

```yaml
steps:
  - id: result
    uses: wait
    with:
      triggers:
        - when: custom.finished
          match: { ticket: "{{ facts.ticket }}", ok: true }
          then: { uses: wait.resolve, with: { outcome: success } }
        - when: custom.finished
          match: { ticket: "{{ facts.ticket }}", ok: false }
          then: { uses: wait.resolve, with: { outcome: fail } }
      watch: { uses: acme.status, with: { ticket: "{{ facts.ticket }}" }, every: 1m }
```

Inline declarations reuse the standalone Trigger schema and engine. `watch` is optional and remains quest-scoped. The binding renders once when the step parks; its event cursor and unique waiting-attempt token are persisted atomically with the waiting state. Only events after that cursor can resolve it. If both outcomes occur in the same event batch, failure wins.

`wait.resolve` accepts only `outcome: success|fail`. It is available only inside a Trigger bound to that waiting attempt, never as a pipeline step, cron action or standalone Trigger action. It cannot select a target quest or step. Resolution stores `{ event, payload }` outputs and applies the FSM transactionally; replay and old attempt tokens cannot resolve another wait. Leaving the wait, stopping or looping removes its scoped bindings and Watcher. Restart retains the existing token/cursor rather than rearming a new attempt.

Wait rejects `until`, `failOn` and `react`. Use scoped Triggers instead. Boolean CEL is not a substitute for the removed event-selector `until`.

## Flow control

Pipelines express branching, fan-out, sub-pipelines and cancellation as configuration. No new extension point is involved: `when` and `map` are step fields, `pipeline.call` is a core action (like `pipeline.start`), and `on.cancel` is a pipeline field.

### `when`: skip a step

```yaml
- id: approve
  needs: [review]
  when: "has(labels.env) && labels.env == 'prod'"
  uses: approval
```

`when` is one boolean expression. It may read `facts`, `labels`, `quest`, `steps.<id>.state`, `steps.<id>.outputs`, `input.given` (true when a loop rule, a resume or a message sends this step an input, or forces it to run) and `event` / `eventName` / `eventSource` / `eventKey` (the event that last resolved a `wait` in this quest; payload `{}`, name/source empty and key null before any). A missing key is an evaluation error (the quest blocks with the step id), so guard optional keys with `has()`. A false result moves the step to `skipped` through the state machine; its dependants still run. `with.onlyOnLoop` is rejected; use `when: "input.given == true"`.

### `map`: fan out over a list

```yaml
- id: research
  needs: [topics]
  uses: pipeline.call
  map: { over: steps.topics.outputs.items, maxParallel: 3 }
  with: { pipeline: research-topic, prompt: "{{ item }}", result: report }
```

`over` is a dotted path (not a template or expression) to a list; it must resolve to a list when the step runs (typically a step output it needs, or a fact). The step runs once per element with `{{ item }}` and `{{ index }}` available in `with` (rename `item` with `as:`). At most `maxParallel` (1 to 64, default 4) items are in flight. The step then outputs `items` (each element's outputs, in list order) and `count`.

- Durable: the list and every finished element are stored with the step, so a retry or daemon restart resumes with only the unfinished elements. Elements that call a pipeline keep their child quest; a restart adopts it.
- All elements run before the step is judged. If any failed the step fails with `N of M items failed: #i: reason`, and `on.fail` applies to the step as a whole.
- A group of steps per element is a pipeline: use `uses: pipeline.call` so each element runs a child quest. Inline step groups are not supported.
- Not allowed on `wait`, `approval` or `agent` steps (each element would share one conversation; call a pipeline that runs the agent instead). Elements run one at a time unless the action is parallel-safe.

### `pipeline.call`: run a pipeline and wait

```yaml
- id: review
  uses: pipeline.call
  maxWait: 2h
  with:
    pipeline: code-review # pipeline id; a template is allowed
    prompt: "{{ steps.plan.outputs.text }}"
    facts: { ticket: "{{ facts.ticket }}" }
    labels: { team: platform }
    result: report # optional: child step whose outputs become outputs.result
```

It starts a child quest linked to the caller in `quest_links` (kind `call:<step>:<token>`) and parks the step `waiting`. When the child completes the caller is woken through a durable job and the step succeeds with `questId`, `steps` (every child step's outputs) and `result`. A child that is stopped fails the step; a child that is blocked on a human keeps the caller waiting. Compare `pipeline.start`, which starts a quest and carries on without waiting (link kind `spawn`).

- Static checks: the target must exist and be enabled when it is not a template; pipelines may not call each other in a cycle; `pipeline.call` is not available from a trigger, cron or webhook `then` (use `pipeline.start`). Calls nest at most 8 levels at run time.
- Time spent waiting counts towards the caller's `limits.maxMinutes`; raise it on the caller when the child is slow. Use `maxWait` to bound the wait.

### Cancellation

Stopping a quest stops every quest it is waiting on (`call` children, including every in-flight `map` element). The same happens when a `pipeline.call` step fails, times out or is redone, which also forgets the child it started. Children of `pipeline.start` are independent and are not stopped.

```yaml
on:
  cancel:
    - { id: close-pr, uses: script, with: { run: scripts/close-pr.sh }, timeout: 2m }
    - { id: tell, uses: channel.send, with: { message: "{{ quest.title }} was cancelled" } }
```

`on.cancel` lists compensation steps. They run in order after the quest and its children have stopped, once per cancellation, even across a restart (a step interrupted by a crash may run again, so make them idempotent). A failing step is logged as a `compensation` event and does not stop the rest. They ignore the quest time budget, cannot be `wait`, `approval` or `pipeline.call`, and a quest that already completed is not compensated.

## Templates and expressions

Templates parse at load. Only dotted paths and `|` fallbacks are accepted; operators, calls, Jinja/Handlebars blocks and nested `{{` are errors with file and line.

Expressions appear only in `when` (a step), `if` (a Trigger and `on.<outcome>.when`). A `wait` step has no `until`; its conditions are the `if` and `match` of scoped Triggers. Prefer `match:` (equality on payload fields) whenever it is enough.

Every event source, including webhooks, watchers and waits, uses `event.<field>` for payload reads and flat `eventName`, `eventSource`, `eventKey` metadata roots. `match:` keys are relative to the payload. Webhook payloads are `{ body, headers, query?, repo }` with lowercase header names: use `match: { body.action: labeled, headers.x-github-event: issues }`, `if: 'event.body.action == "labeled"'`, and `{{ event.body.issue.title }}`. There are no bare payload, `payload.*` or `headers.*` expression/template roots, nor an `event.` alias for the body. A payload's own `name`, `source` and `key` never become event metadata.

Expressions are a CEL subset. After parse, the AST may only contain field reads, literals, `== != < <= > >=`, `in`, `&& || !`, and `has()`. Other calls, macros (`map`, `filter`, `exists`), arithmetic and string concatenation are rejected. Length and depth are capped.

A name containing `-` (a step id such as `approve-reply`, or an output key) cannot be written with dots, because `steps.approve-reply.state` is read as a subtraction. Index it with a quoted literal instead: `steps["approve-reply"].state == "succeeded"` (single quotes work too, and so does `steps["a-b"].outputs["next-step"]`). The index must be a literal. A rejected dotted attempt reports the bracket form to use. Arithmetic stays rejected.

## Editor schemas

Generated files live in `schemas/<concept>.schema.json`. `bun run check` fails when they are stale (`config:schema --check`) or when a concept schema is not strict, marks a non-allowlisted field as `expr`/`template`, or lets `run`/`parser`/`filter`/`send` be anything other than a path.
