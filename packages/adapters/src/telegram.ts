import { Bot, InlineKeyboard } from "grammy";
import type { NotifierPort } from "@arise/core";
import { formatMessage } from "./notifier.js";

export type TelegramAction = "approve" | "reject" | "stop" | "accept";
export type ControlAction = TelegramAction | "retry";
export type SayKind = "answer" | "feedback" | "steer" | "reply";
export type PlanModeFlag = "grill" | "direct";

export interface TelegramControl {
  quest(prompt: string, opts: { repo?: string; planMode?: PlanModeFlag }): Promise<string>;
  status(): Promise<string>;
  show(prefix: string): Promise<string>;
  repos(): Promise<string>;
  act(action: ControlAction, prefix: string): Promise<string>;
  say(kind: SayKind, prefix: string, text: string): Promise<string>;
  stopAll(): Promise<string>;
  resume(): Promise<string>;
}

export type TelegramCommand =
  | { kind: "help" }
  | { kind: "status" }
  | { kind: "repos" }
  | { kind: "resume" }
  | { kind: "stopAll" }
  | { kind: "quest"; prompt: string; repo?: string; planMode?: PlanModeFlag }
  | { kind: "show"; id: string }
  | { kind: "act"; action: ControlAction; id: string }
  | { kind: "say"; verb: Exclude<SayKind, "reply">; id: string; text: string }
  | { kind: "invalid"; usage: string };

const MAX_TEXT = 3500;
const ACTIONS: readonly string[] = ["approve", "reject", "stop", "accept"];
const ID_COMMANDS: readonly string[] = ["approve", "reject", "retry"];
const SAY_COMMANDS: readonly string[] = ["answer", "feedback", "steer"];

const COMMAND_MENU: readonly { command: string; description: string }[] = [
  { command: "help", description: "Show commands" },
  { command: "quest", description: "Start a quest: /quest [--grill|--direct] [--repo name] prompt" },
  { command: "status", description: "List quests" },
  { command: "show", description: "Show a quest timeline: /show id" },
  { command: "approve", description: "Approve plan or merge: /approve id" },
  { command: "reject", description: "Reject a quest: /reject id" },
  { command: "retry", description: "Re-arise a quest: /retry id" },
  { command: "answer", description: "Answer questions: /answer id text" },
  { command: "feedback", description: "Request plan changes: /feedback id text" },
  { command: "steer", description: "Steer a running agent: /steer id text" },
  { command: "stop", description: "Stop a quest or all: /stop id|all" },
  { command: "resume", description: "Clear the global stop" },
  { command: "repos", description: "List registered repos" },
];

function parseQuestArgs(rest: string): TelegramCommand {
  const tokens = rest.split(/\s+/).filter((t) => t !== "");
  let planMode: PlanModeFlag | undefined;
  let repo: string | undefined;
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === "--grill" || token === "--direct") {
      planMode = token === "--grill" ? "grill" : "direct";
      index += 1;
    } else if (token === "--repo" && tokens[index + 1] !== undefined) {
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

function parseIdCommand(name: string, rest: string): TelegramCommand {
  const [id = "", ...more] = rest.split(/\s+/).filter((t) => t !== "");
  if (id === "") return { kind: "invalid", usage: `/${name} <id>` };
  if (name === "show") return { kind: "show", id };
  if (ID_COMMANDS.includes(name)) return { kind: "act", action: name as ControlAction, id };
  const text = more.join(" ");
  if (text === "") return { kind: "invalid", usage: `/${name} <id> <text>` };
  return { kind: "say", verb: name as Exclude<SayKind, "reply">, id, text };
}

export function parseTelegramCommand(input: string): TelegramCommand | undefined {
  const match = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(input.trim());
  if (match === null) return undefined;
  const name = match[1] ?? "";
  const rest = (match[2] ?? "").trim();
  if (name === "start" || name === "help") return { kind: "help" };
  if (name === "status") return { kind: "status" };
  if (name === "repos") return { kind: "repos" };
  if (name === "resume") return { kind: "resume" };
  if (name === "quest") return parseQuestArgs(rest);
  if (name === "stop") {
    if (rest === "" || rest === "all") return { kind: "stopAll" };
    return { kind: "act", action: "stop", id: rest };
  }
  if (name === "show" || ID_COMMANDS.includes(name) || SAY_COMMANDS.includes(name)) return parseIdCommand(name, rest);
  return { kind: "invalid", usage: "/help" };
}

export interface TelegramNotifier extends NotifierPort {
  progress(questId: string, text: string): Promise<void>;
  start(): void;
  stop(): Promise<void>;
}

const HELP_VI = [
  "Lệnh arise:",
  "/quest [--grill|--direct] [--repo tên] <mô tả> - tạo quest",
  "/status - danh sách quest",
  "/show <id> - timeline quest",
  "/approve <id> - duyệt plan hoặc merge",
  "/reject <id> - từ chối",
  "/retry <id> - chạy lại",
  "/answer <id> <nội dung> - trả lời câu hỏi (vd: 1B; 2A; 3: tự viết, hoặc yes all)",
  "/feedback <id> <nội dung> - yêu cầu sửa plan",
  "/steer <id> <nội dung> - điều hướng agent",
  "/stop [id|all] - dừng",
  "/resume - bỏ dừng toàn cục",
  "/repos - danh sách repo",
  "Trả lời trực tiếp tin nhắn [id] cũng được.",
].join("\n");

const HELP_EN = [
  "arise commands:",
  "/quest [--grill|--direct] [--repo name] <prompt> - start a quest",
  "/status - list quests",
  "/show <id> - quest timeline",
  "/approve <id> - approve plan or merge",
  "/reject <id> - reject",
  "/retry <id> - re-arise",
  "/answer <id> <text> - answer questions (e.g. 1B; 2A; 3: custom, or yes all)",
  "/feedback <id> <text> - request plan changes",
  "/steer <id> <text> - steer an agent",
  "/stop [id|all] - stop",
  "/resume - clear the global stop",
  "/repos - list repos",
  "Replying to a [id] message also works.",
].join("\n");

async function run(command: TelegramCommand, control: TelegramControl, locale: string): Promise<string> {
  switch (command.kind) {
    case "help":
      return locale === "vi" ? HELP_VI : HELP_EN;
    case "status":
      return control.status();
    case "repos":
      return control.repos();
    case "resume":
      return control.resume();
    case "stopAll":
      return control.stopAll();
    case "show":
      return control.show(command.id);
    case "act":
      return control.act(command.action, command.id);
    case "say":
      return control.say(command.verb, command.id, command.text);
    case "quest":
      return control.quest(command.prompt, {
        ...(command.repo === undefined ? {} : { repo: command.repo }),
        ...(command.planMode === undefined ? {} : { planMode: command.planMode }),
      });
    case "invalid":
      return `Usage: ${command.usage}`;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createTelegramNotifier(opts: {
  token: string;
  chatId: number;
  locale: string;
  control: TelegramControl;
}): TelegramNotifier {
  const bot = new Bot(opts.token);
  const progressIds = new Map<string, number>();
  const label: Record<TelegramAction, string> =
    opts.locale === "vi"
      ? { approve: "Duyệt", reject: "Từ chối", stop: "Dừng", accept: "Chấp nhận gợi ý" }
      : { approve: "Approve", reject: "Reject", stop: "Stop", accept: "Accept recommendations" };

  bot.catch(() => undefined);

  bot.on("callback_query:data", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const [kind, action, questId] = ctx.callbackQuery.data.split(":");
    if (kind !== "act" || action === undefined || questId === undefined || !ACTIONS.includes(action)) return;
    const reply = await opts.control.act(action as TelegramAction, questId).catch(errorText);
    await ctx.answerCallbackQuery({ text: reply.slice(0, 190) });
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const command = parseTelegramCommand(ctx.msg.text);
    if (command !== undefined) {
      const reply = await run(command, opts.control, opts.locale).catch(errorText);
      await ctx.reply(reply.slice(0, MAX_TEXT));
      return;
    }
    const prefix = /^\[([0-9a-f]{8})\]/.exec(ctx.msg.reply_to_message?.text ?? "")?.[1];
    if (prefix === undefined) return;
    const reply = await opts.control.say("reply", prefix, ctx.msg.text).catch(errorText);
    await ctx.reply(reply.slice(0, MAX_TEXT));
  });

  async function progress(questId: string, text: string): Promise<void> {
    const body = text.slice(0, MAX_TEXT);
    const existing = progressIds.get(questId);
    if (existing !== undefined) {
      const edited = await bot.api.editMessageText(opts.chatId, existing, body).then(
        () => true,
        (err: unknown) => errorText(err).includes("not modified"),
      );
      if (edited) return;
    }
    const sent = await bot.api.sendMessage(opts.chatId, body);
    progressIds.set(questId, sent.message_id);
  }

  return {
    async notify(e) {
      const kb = new InlineKeyboard();
      for (const a of e.actions ?? []) kb.text(label[a], `act:${a}:${e.questId}`);
      await bot.api.sendMessage(
        opts.chatId,
        formatMessage(e, opts.locale).slice(0, MAX_TEXT),
        (e.actions?.length ?? 0) > 0 ? { reply_markup: kb } : {},
      );
    },
    progress,
    start() {
      void bot.api.setMyCommands([...COMMAND_MENU]).catch(() => undefined);
      void bot.start();
    },
    async stop() {
      await bot.stop();
    },
  };
}
