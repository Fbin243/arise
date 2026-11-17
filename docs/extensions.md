# Writing an extension

Arise core is generic. Anything domain specific (a forge, a chat tool, a planning protocol, a company system) is an extension: a TypeScript module that conforms to the interface in `@arise/sdk` (`packages/sdk`). Only extensions that pass validation are loaded and usable.

## What an extension can contribute

| Field             | Purpose                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `steps`           | pipeline step kinds: `{ schema, parallelSafe?, run(ctx), signal?(ctx, signal) }`                          |
| `probes`          | one-shot checks that return events, run by cron jobs and by `wait.poll`: `{ schema, run(ctx) -> events }` |
| `events`          | declared event names with a zod payload schema; emitted events are validated against it                   |
| `webhooks`        | webhook providers: `{ verify?(req), parse(req, ctx) }` that map a raw delivery to events                  |
| `ports`           | replace `runtime`, `workspace`, `shell` or `notifier` implementations                                     |
| `setup`           | `setup(host, config) -> { stop, notifier? }` for long-lived work (a bot, subscriptions, registrations)    |
| `configSchema`    | zod schema for `extensions.<id>` in `config.yaml`                                                         |
| `requiredEnv`     | env vars that must be present                                                                             |
| `defaultPipeline` | pipeline id used when a quest names none                                                                  |

An extension directory can also ship registry data next to `index.ts`: `bots/`, `skills/`, `tools/`, `mcps/`, `pipelines/`, `cron/`, `webhooks/`. These load as `builtin` entries (for bundled extensions) and take part in the usual `defaults -> ~/.arise -> project` resolution.

## Minimal example

`~/.arise/extensions/hello/index.ts`:

```ts
import { API_VERSION, defineExtension, defineProbe, defineStep, outcome, z } from "@arise/sdk";

const Config = z.object({ greeting: z.string().default("hello") });
type Config = z.infer<typeof Config>;

const Say = z.object({ to: z.string().default("world") });

export const extension = defineExtension<Config>({
  id: "hello",
  apiVersion: API_VERSION,
  description: "Minimal example extension",
  configSchema: Config,
  events: {
    "hello.greeted": z.object({ to: z.string() }),
  },
  steps: {
    "hello.say": defineStep<z.infer<typeof Say>, Config>({
      schema: Say,
      async run(ctx) {
        const text = `${ctx.config.greeting} ${ctx.options.to}`;
        ctx.facts.set("hello.last", text);
        ctx.emit("hello.greeted", { to: ctx.options.to });
        await ctx.notify({ kind: "info", text });
        return outcome("success", text);
      },
    }),
  },
  probes: {
    "hello.ping": defineProbe({
      schema: z.object({ to: z.string() }),
      async run(ctx) {
        return [{ name: "hello.greeted", payload: { to: ctx.options.to }, key: `ping:${String(ctx.now)}` }];
      },
    }),
  },
});
```

The same file is `examples/extensions/hello/index.ts`. Enable it by copying it to `~/.arise/extensions/hello/`; configure it under `extensions.hello` in `config.yaml`. A pipeline then uses it by namespaced id:

```yaml
id: greet
steps:
  - { id: hi, kind: hello.say, with: { to: team } }
  - id: wait-for-ping
    kind: wait
    needs: [hi]
    until: { event: hello.greeted, match: { to: team } }
    poll: { every: 30s, probe: hello.ping, with: { to: team } }
```

Extensions may import only `@arise/sdk` (enforced for the bundled ones by `scripts/rules.ts`). `@arise/sdk` resolves to the host's copy automatically, so user extensions need no `node_modules`; any other package they import must be resolvable from their own directory.

## Step contract

`run(ctx)` returns `outcome(kind, detail)` with `success`, `fail`, `changes`, `wait` or `halt`. The engine applies `on.fail` / `on.changes` loop rules, parks the quest on `halt` and re-runs `wait` steps whenever an event arrives. `parallelSafe: true` lets the step run beside other ready steps.

`ctx` gives you the quest (`ctx.quest()`), validated `ctx.options` (the step's `with`) and `ctx.config`, plus: `facts` (per-quest key/value store), `ports`, `dir()`, `repoPath()`, `baseBranch`, `render(template)`, `agent(bot, prompt, { session? })`, `commit(message)`, `diff()`, `rebaseAndPush()`, `block(reason)`, `needsHuman(reason, actions)`, `bail()` (budget and STOP guards), `bumpLoop(max, message)`, `emit(name, payload, { key? })`, `notify({ kind, text, title?, actions? })`, `event(kind, detail)` (timeline), `hint({ status, lane })` (dashboard status; `null` clears) and `pauseClock()/resumeClock()` for time spent waiting on a person.

A step may implement `signal(ctx, { kind: "approve" | "accept" | "answer" | "feedback" })` to react to human actions on a halted or waiting quest. It returns `{ handled, error?, rerun?, status? }`: `rerun` re-enqueues the quest from its resume point, `status: "success"` marks the step done.

## Events, facts and waiting

- Events live in the `events` table: `{ id, name, key, payload, source, created_at }`. A non-null `key` makes `(name, key)` idempotent, so a probe that reports the same state twice emits once.
- Names: `<ext>.<name>` declared by an extension, `quest.*` (core, for example `quest.steer { quest, text }`), or `custom.*` (free, no declaration needed).
- Facts are the generic per-quest key/value store (`ctx.facts`, `{{pr.number}}`-style placeholders in templates). Extensions agree on key prefixes (`pr.*` by github, `plan.*` by code); `hint` holds the status hint, `session.<name>` stored agent sessions.
- A `wait` step declares:
  - `until` (one or more `{ event, match }`): succeed on the first matching event emitted after the step began,
  - `failOn`: fail the step on a matching event,
  - `react`: `[{ event, match, bot, prompt, commit?, push? }]` run an agent once per matching event (bounded by `limits.maxFixLoops`), then keep waiting,
  - `poll: { every, probe, with }`: while the step waits the engine registers a temporary cron job bound to the quest that runs the probe every `every`. It cannot be toggled and is removed when the step ends or the quest stops.
- `match` compares payload fields with shallow equality; values may use templates such as `"{{pr.number}}"`.

## Webhook providers

A provider turns a raw delivery into events. Reference it from a `webhooks/<id>.yaml` with `verify: { provider: "<ext>.<name>" }` and `parser: "<ext>.<name>"`; the github extension's `github.hooks` is the model (signature check, `check_suite`/`pull_request` to `github.ci.finished`, `github.review.changes`, `github.pr.merged`, ...). Plain webhooks need no extension:

```yaml
id: ci
secret: CI_HOOK_SECRET
verify: { kind: hmac-sha256, header: x-signature, prefix: "sha256=" }
deliveryHeader: x-delivery-id
filter: { payload.kind: build }
actions:
  - emit: custom.built
    payloadMap: { build: payload.build.number }
    key: "build-{{payload.build.number}}"
  - cron: tidy
    filter: { payload.build.ok: true }
  - pipeline: shell-checks
    repo: my-repo
    prompt: "build {{payload.build.number}}"
```

`filter` paths are `payload.*`, `headers.*` or `repo`; a bare path means `payload.<path>`.

## Validation rules

An extension is checked at load. If anything fails it is marked `invalid`, its problems are listed (`GET /api/extensions`, the Extensions tab, `arise extension list`), and the daemon carries on:

- `apiVersion` must equal the host's `API_VERSION`.
- `id` matches `[a-z][a-z0-9-]*` and equals its directory name.
- Every step, probe, event and webhook provider id is namespaced `<id>.<name>`; ids are unique across contributions, and two extensions at the same load level with the same id are both rejected (a later level overrides an earlier one).
- Every `schema` is a zod schema and every `run` / `parse` is a function.
- `requiredEnv` variables are set.
- `extensions.<id>` in `config.yaml` parses against `configSchema` (without one it must be an object).

Pipelines are validated against the active extensions: unknown steps, probes, events and webhook providers are rejected with a message that says whether the extension is missing, disabled or invalid, step `with` options are checked against the step schema, and the removed `watchers:` key fails with a pointer to `wait.until` / `wait.poll`.

Set `extensions.<id>.enabled: false` (or use the Extensions tab) to disable an extension without removing it.

## Load locations

1. `extensions/` in the arise repo (`bundled`): `code`, `github`, `telegram`.
2. `~/.arise/extensions/<id>/index.ts` (`user`).
3. `<project>/.arise/extensions/<id>/index.ts` (`project`).

The module must export `extension`. Extensions run in the daemon process with full privileges: install only code you trust.
