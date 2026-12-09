export type ChatCommand =
  | { kind: "message"; text: string }
  | { kind: "new"; text: string }
  | { kind: "stop" }
  | { kind: "interrupt" }
  | { kind: "delete" }
  | { kind: "agent"; agent: string }
  | { kind: "help" }
  | { kind: "invalid"; error: string };

export const CHAT_COMMANDS: { usage: string; summary: string }[] = [
  { usage: "/new [message]", summary: "Start a new session, with an optional first message." },
  { usage: "/stop", summary: "Stop the current session." },
  { usage: "/interrupt", summary: "Interrupt the agent's current turn." },
  { usage: "/delete", summary: "Delete the current session and its messages." },
  { usage: "/agent <id>", summary: "Choose the agent for new sessions." },
  { usage: "/help", summary: "List the chat commands." },
];

function bare(name: string, rest: string, command: ChatCommand): ChatCommand {
  return rest === "" ? command : { kind: "invalid", error: `/${name} takes no arguments.` };
}

export function parseChatCommand(input: string): ChatCommand {
  const text = input.trim();
  if (!text.startsWith("/") || text.startsWith("//")) return { kind: "message", text: text.replace(/^\/\//, "/") };
  const match = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
  const name = (match?.[1] ?? "").toLowerCase();
  const rest = (match?.[2] ?? "").trim();
  switch (name) {
    case "new":
      return { kind: "new", text: rest };
    case "stop":
      return bare(name, rest, { kind: "stop" });
    case "interrupt":
      return bare(name, rest, { kind: "interrupt" });
    case "delete":
      return bare(name, rest, { kind: "delete" });
    case "help":
      return bare(name, rest, { kind: "help" });
    case "agent":
      return /^\S+$/.test(rest) ? { kind: "agent", agent: rest } : { kind: "invalid", error: "Usage: /agent <id>" };
    default:
      return { kind: "invalid", error: `Unknown command /${name}. Type /help for the list.` };
  }
}
