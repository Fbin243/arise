# Glossary

## Events to work

| Term    | Meaning                                                                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source  | Where an event comes from: a cron job, a webhook or a watcher. Each is compiled into a trigger (`packages/core/src/triggers/compile.ts`).           |
| Trigger | Connects an event name to an action, with dedupe, debounce, rate and concurrency limits. See [Triggers and events](scripts.md#triggers-and-events). |
| Action  | Work a trigger or step runs. It comes from core, an integration or a pack.                                                                          |
| Event   | A named occurrence in the daemon. `trigger.when` is an event name.                                                                                  |

The flow is Source → Trigger → Action.

## Where things come from

| Term        | Meaning                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| Integration | TypeScript code built into arise. It can contribute actions, watchers, webhooks, channels and events.                    |
| Pack        | YAML plus out-of-process scripts, installed with `arise pack add`. It can depend on integrations. See [Packs](packs.md). |

Action, watcher, webhook, channel and event can each be provided by an integration or by a pack.

## Running work

| Term     | Meaning                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| Pipeline | A reusable definition of steps.                                                                              |
| Quest    | One run of a pipeline for a request.                                                                         |
| Step     | One unit in a pipeline. `step.when` is an expression.                                                        |
| Script   | An executable that implements an action or a hook through the [shared protocol](scripts.md#shared-protocol). |
| Route    | A rule that selects the pipeline for a request. See [Route scripts](scripts.md#route-scripts).               |
| Facts    | Values recorded about a quest.                                                                               |
| Outputs  | Values a step returns.                                                                                       |

## Agents and safety

| Term       | Meaning                                                                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tool       | An allowlist entry for a shell command an agent may run. It is matched as a command prefix. It is not a sandbox and not a function the model calls. |
| Permission | What an agent may do in its runtime.                                                                                                                |
| Guardrail  | A check that runs around agent steps. It is separate from permissions. See [Guardrails](scripts.md#guardrails).                                     |

## Delivery

| Term    | Meaning                                                                                                                                                                                         |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Channel | A named destination for notifications and questions. It sends only; it does not receive. Inbound requests arrive through webhooks, which routes can match. See [Channels](scripts.md#channels). |
