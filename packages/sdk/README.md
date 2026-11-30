# @arise/sdk

This package defines arise's TypeScript contracts for first-party integrations and runtime/process adapters, plus the out-of-process script protocol. It is not an HTTP client and is unrelated to `@opencode-ai/sdk`.

These APIs do not provide a user plugin loader. Builtin TypeScript definitions are statically registered by the application. User extensions are [scripts](../../docs/scripts.md), YAML definitions and [packs](../../docs/packs.md); the daemon does not import user TypeScript.

`API_VERSION` is **1**, the same number as the product major version. Registered modules whose `apiVersion` does not match the host are rejected. Packs declare a compatible product range, such as `arise: ">=1.0 <2"`; their own versions are independent.

Licensed under Apache-2.0.

## Subpaths

| Import                | Audience                 | Contents                                                                                                                                                            |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@arise/sdk/plugin`   | integration contributors | `defineAction`, `defineGuardrail`, `defineChannel`, `defineWatcher`, `defineRuntime`, `defineWebhookParser`, capabilities, `AriseClient`, signals and extension I/O |
| `@arise/sdk/ports`    | adapter authors          | `AgentRuntime` / `RuntimePort`, `ScriptPort`, `ShellPort`, notification and process I/O                                                                             |
| `@arise/sdk/protocol` | script authors           | `SCRIPT_PROTOCOL`, `SCRIPT_KINDS`, parsed `ScriptOutput`, builtin delivery targets and webhook signatures                                                           |

`@arise/sdk` re-exports all three. The SDK imports no other arise package. Builtins use these contracts and may use `@arise/client` for daemon HTTP calls. SDK `AriseClient` is an interface, not the concrete HTTP transport.

## Extension points

There are exactly six contracts:

- **Action:** validated step options/outputs, execution results and optional signal handling.
- **Watcher:** polling input, state and emitted events.
- **Webhook parser:** verification and payload-to-event parsing.
- **Runtime:** agent execution, capabilities and abort.
- **Guardrail:** allow, block, modify or after-agent retry decisions.
- **Channel:** notification delivery.

There is no separate Integration lifecycle. `Module` groups first-party `define*` contributions; the builtin registration supplies an asset directory alongside them. It is not a seventh extension point.

## Results and script protocol

Native actions return `ActionResult` with `kind`, `detail` and optional `outputs`/`needsHuman`. Kinds are `success`, `fail`, `revise`, `wait`, `halt`, `timeout`, `retry`, `pause`.

Do not copy this list into a file script's JSON `outcome`. The process runner uses protocol `1` by default, or `2` when a script step or file-declared action asks for it (`SCRIPT_PROTOCOLS`, `SCRIPT_OUTCOMES_V2`, `ScriptCall.protocol`), kinds `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`, and parsed outputs `silent`, `text`, `json`, `failed`. Each caller interprets that output:

- Generic script file steps accept success/fail/revise/wait/retry and receive the generic quest/step envelope; with protocol 2 they also accept halt and receive `params`.
- File-declared actions receive options under `params`, require JSON and accept success/fail/revise/wait/halt; with protocol 2 they share the file step's envelope and outcomes, accept silent/text output and apply `facts`, `events`, `notify` and `repo` for the capabilities they list in `requires`.
- Shell steps do not use JSON stdin/stdout protocol.

See [Scripts](../../docs/scripts.md) for exact fields, silence semantics, timeouts and side effects.

## Configuration and runtime data

Agents, pipelines, triggers, cron, skills, MCP definitions and event schemas are configuration, not additional SDK lifecycles. `routes` in `config.yaml` chooses the pipeline for a request without an explicit pipeline; there is no default pipeline.

Quest facts, outputs, labels and step state are scoped to each quest, not shared global state. There is no workspace or notifier port: the neutral `repo` capability can be unavailable for a repository-free quest, concrete repository behavior lives outside the SDK, and notifications go through Channels.
