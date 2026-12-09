# Chat

The dashboard **Chat** page (`#/chat`, shortcut `g h`) manages long-lived
conversations with one agent. A chat belongs to no pipeline and no quest run: it
is stored in the `chats` and `chat_messages` tables, runs the agent directly on
its runtime and resumes the same agent session for every later message.

The thread shows each message next to the agent's full transcript for that
turn: reasoning, tool calls, skills and MCP calls, the same view as quest logs.
How much reasoning appears depends on the model: some providers return only
short summaries.

A chat is `working` while a turn runs, `idle` when it waits for the next
message and `closed` after `/stop`. Messages sent while a turn runs are queued in
order. A new message reopens a closed chat. When the daemon restarts, unanswered
messages of open chats are run again. Each turn's cost is recorded on the
message and summed on the chat.

A chat may be linked to a quest (`arise chats new --quest <id>`); its first turn
then tells the agent which quest it is about.

## Commands

Type a command in the composer instead of a message. Start a message with `//`
to send a literal leading `/`.

| Command          | Effect                                                             |
| ---------------- | ------------------------------------------------------------------ |
| `/new [message]` | Start a new chat, with the message as its first prompt when given. |
| `/stop`          | Stop the open chat and close it.                                   |
| `/interrupt`     | Interrupt the agent's current turn and keep the chat.              |
| `/delete`        | Delete the current chat and its messages.                          |
| `/agent <id>`    | Use another agent for new chats.                                   |
| `/help`          | List the commands.                                                 |

A plain message continues the selected chat, or starts a new one when none is
selected. New chats use the agent picked in the composer, `arise` by default.

The same operations are available from the CLI (`arise chats ...`), MCP
(`arise_chat_*`) and HTTP (see [API](api.md#agent-chats)), so agents can talk to
each other through `arise chats send`.

## An admin agent

Chats work with any agent. To manage arise itself, define an agent with id
`arise` in `~/.arise/agents/` and give it the arise MCP server and the admin
skills, for example:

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
The agent works with its own tools and permissions; chat adds no extra sandbox.
