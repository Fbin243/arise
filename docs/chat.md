# Chat

The dashboard **Chat** page (`#/chat`, shortcut `g h`) talks to one agent in a
long-lived session. Each session is a quest that runs the built-in
`conversation` pipeline from `arise/code`:

1. `talk` runs the selected agent with the first message as its prompt.
2. `open` waits for the `custom.conversation.close` event for that quest, so the
   quest stays open and every later message continues the same recorded agent
   session through [step agent chat](insights/step-agent-chat.md).

Waiting time does not count against the quest time budget; cost still uses the
quest limits. Stopping the quest ends the session, and a closed session no
longer accepts messages.

The agent is stored in the `conversation.agent` fact. The page lists the quests
that have this fact, newest first.

## Commands

Type a command in the composer instead of a message. Start a message with `//`
to send a literal leading `/`.

| Command          | Effect                                                                |
| ---------------- | --------------------------------------------------------------------- |
| `/new [message]` | Start a new session, with the message as its first prompt when given. |
| `/stop`          | Stop the open session.                                                |
| `/interrupt`     | Interrupt the agent's current turn and keep the session.              |
| `/agent <id>`    | Use another agent for new sessions.                                   |
| `/help`          | List the commands.                                                    |

A plain message continues the selected open session, or starts a new one when no
open session is selected. New sessions use the agent picked in the composer,
`arise` by default, in the repository selected in the scope picker.

## An admin agent

The page works with any agent. To manage arise itself from chat, define an agent
with id `arise` in `~/.arise/agents/` and give it the arise MCP server and the
admin skills, for example:

```yaml
# ~/.arise/mcps/arise.yaml
id: arise
command: arise
args: [mcp, serve]
```

```yaml
# ~/.arise/agents/arise.yaml
id: arise
name: Arise
role: Manages arise pipelines, agents, quests and the arise repository.
mcps: [arise]
skills: [arise-concepts, arise-pipelines, arise-quests, arise-troubleshoot]
```

Copy the skills you want from `defaults/agent-skills/` into `~/.arise/skills/`.
The agent then edits pipelines, runs quests and resolves issues with its own
tools and permissions; chat adds no extra sandbox.
