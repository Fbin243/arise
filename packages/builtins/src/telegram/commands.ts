import type { ControlAction, SayKind } from "@arise/sdk";

export type PlanModeFlag = "grill" | "direct";
import type { AccountsCommand } from "./accounts-common.js";

export type TelegramCommand =
  | { kind: "help" }
  | { kind: "status" }
  | { kind: "repos" }
  | { kind: "resume" }
  | { kind: "stopAll" }
  | { kind: "quest"; prompt: string; repo?: string; planMode?: PlanModeFlag }
  | { kind: "show"; id: string }
  | { kind: "logs"; id: string }
  | { kind: "worktrees"; id: string }
  | { kind: "worktree"; id: string; target: string }
  | { kind: "act"; action: ControlAction; id: string }
  | { kind: "say"; verb: Exclude<SayKind, "reply">; id: string; text: string }
  | AccountsCommand
  | { kind: "invalid"; usage: string };

const ID_COMMANDS: readonly string[] = ["approve", "reject", "retry"];
const SAY_COMMANDS: readonly string[] = ["answer", "feedback", "steer"];

export const COMMAND_MENU: readonly { command: string; description: string }[] = [
  { command: "help", description: "Show commands" },
  { command: "quest", description: "Start a quest: /quest [--grill|--direct] [--repo name] prompt" },
  { command: "status", description: "List quests" },
  { command: "show", description: "Show a quest timeline: /show id" },
  { command: "logs", description: "Send the full live log: /logs id" },
  { command: "worktree", description: "List or switch a quest worktree: /worktree id [target]" },
  { command: "approve", description: "Approve plan or merge: /approve id" },
  { command: "reject", description: "Reject a quest: /reject id" },
  { command: "retry", description: "Re-arise a quest: /retry id" },
  { command: "answer", description: "Answer questions: /answer id text" },
  { command: "feedback", description: "Request plan changes: /feedback id text" },
  { command: "steer", description: "Steer a running agent: /steer id text" },
  { command: "stop", description: "Stop a quest or all: /stop id|all" },
  { command: "resume", description: "Clear the global stop" },
  { command: "repos", description: "List registered repos" },
  { command: "models", description: "List available models" },
  { command: "model", description: "Show or change agent models" },
  { command: "login", description: "Log in to a provider" },
];

const FLAG = /^(?:--|\u2014|\u2013)([a-z]+)$/;

function flagOf(token: string | undefined): string | undefined {
  return token === undefined ? undefined : FLAG.exec(token)?.[1];
}

function parseQuestArgs(rest: string): TelegramCommand {
  const tokens = rest.split(/\s+/).filter((t) => t !== "");
  let planMode: PlanModeFlag | undefined;
  let repo: string | undefined;
  let index = 0;
  while (index < tokens.length) {
    const flag = flagOf(tokens[index]);
    if (flag === "grill" || flag === "direct") {
      planMode = flag;
      index += 1;
    } else if (flag === "repo" && tokens[index + 1] !== undefined) {
      repo = tokens[index + 1];
      index += 2;
    } else {
      break;
    }
  }
  const prompt = tokens.slice(index).join(" ");
  if (prompt === "") return { kind: "invalid", usage: "/quest [--grill|--direct] [--repo name] <prompt>" };
  return { kind: "quest", prompt, ...(repo === undefined ? {} : { repo }), ...(planMode === undefined ? {} : { planMode }) };
}

function parseModelArgs(rest: string): TelegramCommand {
  const [agent, model] = rest.split(/\s+/).filter((t) => t !== "");
  if (agent === undefined) return { kind: "model" };
  if (agent === "reset") return { kind: "modelReset" };
  if (model === undefined) return { kind: "invalid", usage: "/model <agent|all> <provider/model>" };
  return { kind: "model", agent, model };
}

function parseLoginArgs(rest: string): TelegramCommand {
  const [provider, key] = rest.split(/\s+/).filter((t) => t !== "");
  return { kind: "login", ...(provider === undefined ? {} : { provider }), ...(key === undefined ? {} : { key }) };
}

function parseWorktreeArgs(rest: string): TelegramCommand {
  const [id = "", ...more] = rest.split(/\s+/).filter((t) => t !== "");
  if (id === "") return { kind: "invalid", usage: "/worktree <id> [target]" };
  const target = more.join(" ");
  return target === "" ? { kind: "worktrees", id } : { kind: "worktree", id, target };
}

function parseIdCommand(name: string, rest: string): TelegramCommand {
  const [id = "", ...more] = rest.split(/\s+/).filter((t) => t !== "");
  if (id === "") return { kind: "invalid", usage: `/${name} <id>` };
  if (name === "show") return { kind: "show", id };
  if (name === "logs") return { kind: "logs", id };
  if (ID_COMMANDS.includes(name)) return { kind: "act", action: name as ControlAction, id };
  const text = more.join(" ");
  if (text === "") return { kind: "invalid", usage: `/${name} <id> <text>` };
  return { kind: "say", verb: name as Exclude<SayKind, "reply">, id, text };
}

const PLAIN = new Map<string, TelegramCommand>([
  ["start", { kind: "help" }],
  ["help", { kind: "help" }],
  ["status", { kind: "status" }],
  ["repos", { kind: "repos" }],
  ["resume", { kind: "resume" }],
  ["models", { kind: "models" }],
]);

const WITH_ARGS = new Map<string, (rest: string) => TelegramCommand>([
  ["quest", parseQuestArgs],
  ["model", parseModelArgs],
  ["login", parseLoginArgs],
  ["worktree", parseWorktreeArgs],
]);

export function parseTelegramCommand(input: string): TelegramCommand | undefined {
  const match = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(input.trim());
  if (match === null) return undefined;
  const name = match[1] ?? "";
  const rest = (match[2] ?? "").trim();
  const plain = PLAIN.get(name);
  if (plain !== undefined) return plain;
  const parse = WITH_ARGS.get(name);
  if (parse !== undefined) return parse(rest);
  if (name === "stop") {
    if (rest === "" || rest === "all") return { kind: "stopAll" };
    return { kind: "act", action: "stop", id: rest };
  }
  if (name === "show" || name === "logs" || ID_COMMANDS.includes(name) || SAY_COMMANDS.includes(name)) return parseIdCommand(name, rest);
  return { kind: "invalid", usage: "/help" };
}
