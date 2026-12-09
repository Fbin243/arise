# Monitor

The daemon watchdog (`recovery.watchdogSec`) detects problems deterministically.
The optional monitor hands each new problem to an agent chat (see [Chat](chat.md)),
by default with the `arise` agent, which investigates and fixes it with the arise
CLI, MCP tools and its skills. Run `arise doctor scan` to scan immediately and
`arise doctor quests` to list quest evidence.

## Detection

Configure `modules.doctor` globally or per project:

```yaml
modules:
  doctor:
    enabled: true
    repeatFailures: 3
    repeatCycles: 3
    idleMinutes: 20
    blockedHours: 2
    gateHours: 24
```

The detector considers the latest 256 quest events and 256 transitions. It groups repeated failure/refusal details after normalizing counters, UUIDs and whitespace. Successful work resets failure history. It recognizes suffixes of repeated step-start cycles of 2–12 steps only when failure/revision evidence exists. Running steps with no recent quest events are idle; long human blocks are stuck; approval gates generate reminders only.

`doctor.stuck` and `doctor.reminder` timeline entries retain reason fingerprints, event/transition identifiers and counts. Corresponding bus events are `arise.quest.stuck` and `arise.quest.reminder`; existing channels deliver notifications. Fingerprints deduplicate notifications across watchdog ticks and restarts. `doctor.signal` is evidence, not stored display status. Reads validate its control-state signature; changed control state or completion hides stale evidence. Stuck quests derive the `needs_you` lane.

## Monitor

The monitor is off by default. Configure it in the global `modules.doctor.monitor`:

```yaml
modules:
  doctor:
    monitor:
      enabled: true
      agent: arise
      autonomy: safe
      triggers: [stuck, waiting, checks, runtime, failed]
      maxCostUsd: 1
      dailyCostUsd: 5
```

Triggers:

| Trigger   | Raised when                                                            |
| --------- | ---------------------------------------------------------------------- |
| `stuck`   | the detector reports a new stuck finding for a quest                   |
| `waiting` | an approval gate has waited longer than `gateHours`                    |
| `checks`  | a system check from `arise doctor` starts failing                      |
| `runtime` | the agent runtime check stops being healthy                            |
| `failed`  | a quest terminates with a failed, timed out or halted step after start |

Autonomy levels, given to the agent with every incident:

| Level     | The agent may                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| `observe` | only diagnose and report the cause and a proposed fix                                                           |
| `safe`    | run reversible recoveries (retry, resume, advance) and ask in the chat before anything destructive or permanent |
| `full`    | fix the problem end to end, including configuration, pipeline or code changes, and verify it                    |

Autonomy is an instruction to the agent, not a sandbox: the agent's own permissions, tools and MCP servers bound what it can do.

Each incident has a fingerprint and is handled once (`arise.monitor.incident` bus event keyed by the fingerprint). A quest incident continues the open monitor chat of that quest while its cost is below `maxCostUsd`; otherwise it opens a new chat linked to the quest. System incidents open a new chat. No incident is raised once monitor chats have spent `dailyCostUsd` in the last 24 hours. Failures to open a chat are recorded once as `arise.monitor.error`.

Monitor chats are ordinary chats with origin `monitor`: they appear on the Chat page, under the quest's **Arise** tab in Quest Details, in `arise chats list` and over MCP, and accept follow-up messages like any other chat.
