# @arise/sdk

This package is the extension contract for arise: plugin APIs, adapter SPIs, and the script protocol. It is not an HTTP client and is unrelated to `@opencode-ai/sdk`.

`apiVersion` is **2**. A plugin whose `apiVersion` does not match the host is rejected at load.

## Subpaths

| Import                | Audience        | Contents                                                                                                                                          |
| --------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@arise/sdk/plugin`   | plugin authors  | `defineAction`, `defineGuardrail`, `defineChannel`, `defineWatcher`, `defineRuntime`, `defineWebhookParser`, capabilities, `AriseClient`, signals |
| `@arise/sdk/ports`    | adapter authors | `AgentRuntime` / `RuntimePort`, `ScriptPort`, `ShellPort`                                                                                         |
| `@arise/sdk/protocol` | script authors  | script protocol, webhook signatures, watcher / guardrail / channel I/O                                                                            |

`@arise/sdk` re-exports all three. Built-in packages import `@arise/sdk` only.

## Extension points

There are exactly six: Action, Watcher, Webhook parser, Runtime, Guardrail, Channel. There is no Integration extension. `Module` is only a grouping type for first-party builtins (a list of `define*` contributions plus assets), not a seventh lifecycle. Builtin TypeScript modules export those `define*` contributions plus an asset directory. Configuration (Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema) is YAML. The default pipeline is `config.yaml` `pipeline:`, not a builtin field. Runtime data (Quest, Facts, Outputs, Labels, step state) is not shared across quests. There is no workspace or notifier port: git lives outside the SDK (the `repo` capability is neutral, a quest may have no repo), and notifications go through Channels.
