# @arise/sdk

This package is the extension contract for arise: plugin APIs, adapter SPIs, and the script protocol. It is not an HTTP client and is unrelated to `@opencode-ai/sdk`.

`API_VERSION` is **1**, the same number as the product major version. A plugin whose `apiVersion` does not match the host is rejected at load, and packs declare the range they support (`arise: ">=1.0 <2"`).

Licensed under Apache-2.0.

## Subpaths

| Import                | Audience        | Contents                                                                                                                                          |
| --------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@arise/sdk/plugin`   | plugin authors  | `defineAction`, `defineGuardrail`, `defineChannel`, `defineWatcher`, `defineRuntime`, `defineWebhookParser`, capabilities, `AriseClient`, signals |
| `@arise/sdk/ports`    | adapter authors | `AgentRuntime` / `RuntimePort`, `ScriptPort`, `ShellPort`                                                                                         |
| `@arise/sdk/protocol` | script authors  | script protocol, webhook signatures, watcher / guardrail / channel I/O                                                                            |

`@arise/sdk` re-exports all three. Built-in packages import `@arise/sdk` only.

## Extension points

There are exactly six: Action, Watcher, Webhook parser, Runtime, Guardrail, Channel. There is no Integration extension. `Module` is only a grouping type for first-party builtins (a list of `define*` contributions plus assets), not a seventh lifecycle. Builtin TypeScript modules export those `define*` contributions plus an asset directory. Configuration (Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema) is YAML. Which pipeline serves a request is decided by `routes:` in `config.yaml`; there is no default pipeline. Runtime data (Quest, Facts, Outputs, Labels, step state) is not shared across quests. There is no workspace or notifier port: git lives outside the SDK (the `repo` capability is neutral, a quest may have no repo), and notifications go through Channels.
