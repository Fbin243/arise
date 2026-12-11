# Chat

The dashboard's floating **Arise** bubble is available on every authenticated
page. It only chats with the `arise` agent; there is no Chat sidebar entry or
direct-agent mode in quest chat. The same conversation and unsent draft remain
open when navigating. Use the conversation picker to reopen an Arise chat,
or **New chat** to start another. Starting a chat from a quest attaches that
quest's context; navigating later does not change an existing chat's context.
When open, the chat docks flush to the bottom-right corner of the page and the
launcher button hides; close it with the header's minimize button or **Escape**.
Drag its top edge, left edge or top-left corner (or use arrow keys on the edge
separators) to grow it upward and leftward up to the content area; the size is
remembered. It also supports maximizing and horizontal scrolling of long logs.
The composer spans the full chat column; drag its top edge upward (or press the
arrow keys on it) to enlarge the message box.
Its conversation sidebar resizes from its right edge (or with arrow keys on
the separator), retains its width when collapsed and shows titles on one line.
The collapse toggle stays in the sidebar; New chat is at the bottom.
The sidebar lists each chat once, in the first section it belongs to:
**Pinned**, **In progress** (a turn is running), **In work** (open and not
marked done), then one folder per project for done and closed chats. A chat's
project is the repository of its linked quest; chats without one are under
**No project**. Hovering or focusing a row shows **Pin**/**Unpin** and
**Mark done**/**Track again**; sending a new message to a done chat puts it
back in work. Pins and done marks are stored by the daemon, so every
dashboard sees them. Each section folds from its heading and shows a few rows
at a time with **Show more**; the selected chat always stays visible.
Running chats show a running icon whose tooltip names the current runtime
tool or phase and the elapsed turn time.
These are chat-turn phases, not pipeline steps: linking a quest does not make
the chat part of that quest's pipeline. Completed durations stop ticking;
live clocks stop when the bubble is hidden. Activity is transient and may be
absent for sessions from before daemon startup.
Attach files and images with the paperclip button, by dropping them on the
composer or by pasting an image. Pending files show as chips (images with a
thumbnail) above the message and can be removed before sending; a message may
consist of files alone. Each message takes at most 8 files, 10 MB per file and
20 MB in total. Sent messages show their images and file links in the thread.
The agent reads the files from `$ARISE_HOME/chat-files/`, and models on the
OpenCode runtime also receive images and PDFs directly.

Every chat composer sends with **Enter** and adds a line with **Shift+Enter**;
there is no Send button and no Cmd/Ctrl modifier is required. Empty drafts,
IME composition and pending submissions do not send another message.

Press **g**, then **h** outside a text field to open the Arise bubble and focus
its composer. Repeating the shortcut focuses the existing chat without closing
it or clearing its draft. Customize **Open Arise chat** in Preferences → Keymap.

The legacy **Chat** page (`#/chat`) remains available for existing
links and agent-session management. A chat belongs to no pipeline and no quest run: it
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
message and summed on the chat. Manual chats do not enforce the quest cost
budget. Runtime or provider account quotas still apply and cannot be removed
by changing an Arise chat setting.

A chat may be linked to a quest (`arise chats new --quest <id>`); its first turn
then tells the agent which quest it is about.

## Commands

On the legacy Chat page, type a command in the composer instead of a message. Start a message with `//`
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

## Global Arise chat commands

Open the Arise bubble on any page. Type `/` to see the three commands available in this composer: `/help`, `/interrupt`
(ends the current turn and keeps the session open) and `/stop` (closes the session).
Use the arrow keys to highlight a command, Enter or Tab to fill it in, and
Enter again to execute it; Ctrl/Cmd+Enter also executes directly.
Start with `//` to send a literal slash. Use **New chat** in the sidebar to
start another conversation, or the legacy `#/chat` page for `/agent` and `/delete`.

The conversation follows new messages and growing replies while you are at the
bottom. Scroll up to read older messages without losing your place. Scroll back
to the bottom or choose the **Jump to latest** down arrow to resume following.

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
