import { Bot, InlineKeyboard, InputFile } from "grammy";
import { clampPage, renderProgress, type LiveState } from "./live.js";
import {
  answeredText,
  nextQuestion,
  questionKeyboard,
  questionText,
  shorthand,
  startGrill,
  type GrillLabels,
  type GrillState,
} from "./grill.js";
import { chunkText } from "./chunk.js";
import { markdownToHtml } from "./markdown.js";
import { formatMessage, type ControlAction, type HostControl, type NotifierPort, type PlanModeFlag, type SayKind } from "@arise/core";

export type TelegramAction = "approve" | "reject" | "stop" | "accept";

export type TelegramCommand =
  | { kind: "help" }
  | { kind: "status" }
  | { kind: "repos" }
  | { kind: "resume" }
  | { kind: "stopAll" }
  | { kind: "quest"; prompt: string; repo?: string; planMode?: PlanModeFlag }
  | { kind: "show"; id: string }
  | { kind: "logs"; id: string }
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
  { command: "logs", description: "Send the full live log: /logs id" },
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
  if (name === "logs") return { kind: "logs", id };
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
  if (name === "show" || name === "logs" || ID_COMMANDS.includes(name) || SAY_COMMANDS.includes(name)) return parseIdCommand(name, rest);
  return { kind: "invalid", usage: "/help" };
}

export interface TelegramNotifier extends NotifierPort {
  progress(questId: string, head: string, lines: string[]): Promise<void>;
  start(): void;
  stop(): Promise<void>;
}

const HELP_VI = [
  "Lệnh arise:",
  "/quest [--grill|--direct] [--repo tên] <mô tả> - tạo quest",
  "/status - danh sách quest",
  "/show <id> - timeline quest",
  "/logs <id> - gửi toàn bộ log live dạng file",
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
  "/logs <id> - send the full live log as a file",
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

async function run(command: TelegramCommand, control: HostControl, locale: string): Promise<string> {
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
    case "logs":
      return control.logs(command.id);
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

const CUSTOM_PROMPT = /^\[([0-9a-f]{8})\] Q(\d+):/;

interface Session {
  bot: Bot;
  chatId: number;
  control: HostControl;
  labels: GrillLabels;
  grills: Map<string, GrillState>;
  live: Map<string, { messageId: number; state: LiveState; questId: string }>;
}

function findLive(session: Session, id8: string): { messageId: number; state: LiveState; questId: string } | undefined {
  return [...session.live.entries()].find(([questId]) => questId.startsWith(id8))?.[1];
}

async function sendLog(session: Session, id8: string): Promise<void> {
  const text = await session.control.logs(id8);
  await session.bot.api.sendDocument(session.chatId, new InputFile(Buffer.from(text), `${id8}.txt`));
}

async function repaint(session: Session, id8: string): Promise<void> {
  const entry = findLive(session, id8);
  if (entry === undefined) return;
  const view = renderProgress(id8, entry.state);
  await session.bot.api
    .editMessageText(session.chatId, entry.messageId, view.text, { parse_mode: "HTML", reply_markup: view.keyboard })
    .catch(() => undefined);
}

async function onPage(session: Session, id8: string, direction: string): Promise<void> {
  const entry = findLive(session, id8);
  if (entry === undefined) return;
  entry.state.page = clampPage(entry.state) + (direction === "older" ? 1 : -1);
  await repaint(session, id8);
}

async function sendChunk(session: Session, text: string, extra: Record<string, unknown>): Promise<{ message_id: number }> {
  return session.bot.api
    .sendMessage(session.chatId, markdownToHtml(text), { parse_mode: "HTML", ...extra })
    .catch(() => session.bot.api.sendMessage(session.chatId, text, extra));
}

async function sendHtml(session: Session, text: string, extra: Record<string, unknown> = {}): Promise<{ message_id: number }> {
  const chunks = chunkText(text, MAX_TEXT);
  const last = chunks.length - 1;
  let sent: { message_id: number } = { message_id: 0 };
  for (const [index, chunk] of chunks.entries()) {
    sent = await sendChunk(session, chunk, index === last ? extra : {});
  }
  return sent;
}

async function askNext(session: Session, id8: string, grill: GrillState): Promise<string> {
  const q = nextQuestion(grill);
  if (q === undefined) {
    session.grills.delete(id8);
    const reply = await session.control.say("answer", id8, shorthand(grill));
    await sendHtml(session, `[${id8}] ${reply}`);
    return reply;
  }
  const sent = await session.bot.api.sendMessage(session.chatId, questionText(grill, q, session.labels), {
    parse_mode: "HTML",
    reply_markup: questionKeyboard(id8, grill, q, session.labels),
  });
  grill.messages.set(q.number, sent.message_id);
  return "";
}

async function markDone(session: Session, grill: GrillState, number: number): Promise<void> {
  const q = grill.questions.find((item) => item.number === number);
  const messageId = grill.messages.get(number);
  if (q === undefined || messageId === undefined) return;
  await session.bot.api.editMessageText(session.chatId, messageId, answeredText(grill, q), { parse_mode: "HTML" }).catch(() => undefined);
}

async function closeGrills(session: Session, questId: string): Promise<void> {
  for (const [id8, grill] of session.grills) {
    if (!questId.startsWith(id8)) continue;
    session.grills.delete(id8);
    for (const messageId of grill.messages.values()) {
      await session.bot.api.editMessageReplyMarkup(session.chatId, messageId).catch(() => undefined);
    }
  }
}

async function onGrillTap(session: Session, id8: string, number: number, key: string): Promise<string> {
  const grill = session.grills.get(id8);
  if (grill === undefined) return "expired";
  if (key === "*") {
    await session.bot.api.sendMessage(session.chatId, `[${id8}] Q${String(number)}: type your answer (reply to this message)`);
    return `Q${String(number)}`;
  }
  grill.custom.delete(number);
  grill.picks.set(number, key);
  await markDone(session, grill, number);
  await askNext(session, id8, grill);
  return `${String(number)}${key}`;
}

async function onCallback(session: Session, data: string): Promise<string | undefined> {
  const [kind, a, b, c] = data.split(":");
  if (kind === "act" && a !== undefined && b !== undefined && ACTIONS.includes(a)) {
    if (a === "accept" || a === "stop") await closeGrills(session, b);
    return session.control.act(a as TelegramAction, b);
  }
  if (kind === "qa" && a !== undefined && b !== undefined && c !== undefined) return onGrillTap(session, a, Number(b), c);
  if (kind === "pg" && a !== undefined && b !== undefined) {
    await onPage(session, a, b);
    return "";
  }
  if (kind === "lg" && a !== undefined) {
    await sendLog(session, a);
    return "";
  }
  return undefined;
}

async function onCustomAnswer(session: Session, id8: string, number: number, text: string): Promise<string> {
  const grill = session.grills.get(id8);
  if (grill === undefined) return "expired";
  grill.custom.set(number, text.trim());
  grill.picks.delete(number);
  await markDone(session, grill, number);
  await askNext(session, id8, grill);
  return `Q${String(number)} saved`;
}

export function createTelegramNotifier(opts: { token: string; chatId: number; locale: string; control: HostControl }): TelegramNotifier {
  const bot = new Bot(opts.token);
  const vi = opts.locale === "vi";
  const label: Record<TelegramAction, string> = vi
    ? { approve: "Duyệt", reject: "Từ chối", stop: "Dừng", accept: "Chấp nhận gợi ý" }
    : { approve: "Approve", reject: "Reject", stop: "Stop", accept: "Accept recommendations" };
  const session: Session = {
    bot,
    chatId: opts.chatId,
    control: opts.control,
    labels: {
      accept: label.accept,
      stop: label.stop,
      custom: vi ? "Nhập câu trả lời khác" : "Type your own answer",
      recommended: vi ? "gợi ý" : "recommended",
    },
    grills: new Map(),
    live: new Map(),
  };

  bot.catch(() => undefined);

  bot.on("callback_query:data", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const reply = await onCallback(session, ctx.callbackQuery.data).catch(errorText);
    if (reply === undefined) return;
    await ctx.answerCallbackQuery(reply === "" ? {} : { text: reply.slice(0, 190) });
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const command = parseTelegramCommand(ctx.msg.text);
    if (command?.kind === "logs") {
      await sendLog(session, command.id).catch((err: unknown) => ctx.reply(errorText(err)));
      return;
    }
    if (command !== undefined) {
      const reply = await run(command, opts.control, opts.locale).catch(errorText);
      await sendHtml(session, reply);
      return;
    }
    const replied = ctx.msg.reply_to_message?.text ?? "";
    const custom = CUSTOM_PROMPT.exec(replied);
    if (custom?.[1] !== undefined) {
      await ctx.reply(await onCustomAnswer(session, custom[1], Number(custom[2]), ctx.msg.text));
      return;
    }
    const prefix = /^\[([0-9a-f]{8})\]/.exec(replied)?.[1];
    if (prefix === undefined) return;
    const reply = await opts.control.say("reply", prefix, ctx.msg.text).catch(errorText);
    await sendHtml(session, reply);
  });

  async function progress(questId: string, head: string, lines: string[]): Promise<void> {
    const existing = session.live.get(questId);
    const state: LiveState = { head, lines, page: existing?.state.page ?? 0 };
    const view = renderProgress(questId.slice(0, 8), state);
    const options = { parse_mode: "HTML" as const, reply_markup: view.keyboard };
    if (existing !== undefined) {
      existing.state = state;
      const edited = await bot.api.editMessageText(opts.chatId, existing.messageId, view.text, options).then(
        () => true,
        (err: unknown) => errorText(err).includes("not modified"),
      );
      if (edited) return;
    }
    const sent = await bot.api.sendMessage(opts.chatId, view.text, options);
    session.live.set(questId, { messageId: sent.message_id, state, questId });
  }

  return {
    async notify(e) {
      const id8 = e.questId.slice(0, 8);
      const grill = e.kind === "plan_questions" ? startGrill(e.questId, e.text) : undefined;
      if (grill !== undefined) {
        await closeGrills(session, e.questId);
        session.grills.set(id8, grill);
        await sendHtml(session, formatMessage({ ...e, text: "" }, opts.locale).trim());
        await askNext(session, id8, grill);
        return;
      }
      const kb = new InlineKeyboard();
      for (const a of e.actions ?? []) kb.text(label[a], `act:${a}:${e.questId}`);
      await sendHtml(session, formatMessage(e, opts.locale), (e.actions?.length ?? 0) > 0 ? { reply_markup: kb } : {});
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
