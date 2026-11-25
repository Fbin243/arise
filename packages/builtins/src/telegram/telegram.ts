import { ignoreFailure } from "@arise/sdk";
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
import { HELP_EN, HELP_VI } from "./help.js";
import { createAccountsUi, type AccountsUi } from "./accounts-ui.js";
import { createWorktreeUi, type WorktreeUi } from "./worktrees.js";
import { COMMAND_MENU, parseTelegramCommand, type TelegramCommand } from "./commands.js";
import { eventCard } from "./card.js";
import { createTypingLoop } from "./typing.js";
import { chunkText } from "./chunk.js";
import { markdownToHtml } from "./markdown.js";
import type { ChatBackend } from "./backend.js";
import type { NotifyEvent, ProviderAuthPort } from "@arise/sdk";

export interface LiveStatus {
  working: boolean;
  agent: string;
}

export type TelegramAction = "approve" | "reject" | "stop" | "accept" | "retry";

const MAX_TEXT = 3500;
const ACTIONS: readonly string[] = ["approve", "reject", "stop", "accept", "retry"];

export interface TelegramNotifier {
  notify(e: NotifyEvent): Promise<void>;
  progress(questId: string, head: string, lines: string[], live: LiveStatus): Promise<void>;
  typing(questId: string, on: boolean): void;
  start(): void;
  stop(): Promise<void>;
}

type ControlCommand = Exclude<TelegramCommand, { kind: "models" | "login" | "worktrees" | "worktree" }>;

async function run(command: ControlCommand, control: ChatBackend, locale: string, origin: { actor: string; key: string }): Promise<string> {
  switch (command.kind) {
    case "help":
      return locale === "vi" ? HELP_VI : HELP_EN;
    case "status":
      return await control.status();
    case "repos":
      return await control.repos();
    case "resume":
      return await control.resume();
    case "stopAll":
      return await control.stopAll();
    case "show":
      return await control.show(command.id);
    case "logs":
      return await control.logs(command.id);
    case "act":
      return await control.act(command.action, command.id);
    case "say":
      return await control.say(command.verb, command.id, command.text);
    case "quest":
      return await control.quest(command.prompt, {
        actor: origin.actor,
        key: origin.key,
        ...(command.repo === undefined ? {} : { repo: command.repo }),
        ...(command.planMode === undefined ? {} : { facts: { "plan.mode": command.planMode } }),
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
  control: ChatBackend;
  locale: string;
  warn: (message: string) => void;
  accounts: AccountsUi;
  worktrees: WorktreeUi;
  labels: GrillLabels;
  grills: Map<string, GrillState>;
  live: Map<string, { messageId: number; state: LiveState; questId: string }>;
}

async function showTyping(session: Session): Promise<void> {
  await ignoreFailure(session.bot.api.sendChatAction(session.chatId, "typing"), session.warn);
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
  const view = renderProgress(id8, entry.state, session.locale);
  await session.bot.api
    .editMessageText(session.chatId, entry.messageId, view.text, { parse_mode: "HTML", reply_markup: view.keyboard })
    .then(
      () => undefined,
      (error: unknown) => {
        session.warn(error instanceof Error ? error.message : String(error));
      },
    );
}

async function onPage(session: Session, id8: string, direction: string): Promise<void> {
  const entry = findLive(session, id8);
  if (entry === undefined) return;
  entry.state.page = clampPage(entry.state) + (direction === "older" ? 1 : -1);
  await repaint(session, id8);
}

async function sendChunk(session: Session, text: string, extra: Record<string, unknown>): Promise<{ message_id: number }> {
  try {
    return await session.bot.api.sendMessage(session.chatId, markdownToHtml(text), { parse_mode: "HTML", ...extra });
  } catch (error) {
    session.warn(error instanceof Error ? error.message : String(error));
    return await session.bot.api.sendMessage(session.chatId, text, extra);
  }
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
  await ignoreFailure(
    session.bot.api.editMessageText(session.chatId, messageId, answeredText(grill, q), { parse_mode: "HTML" }),
    session.warn,
  );
}

async function closeGrills(session: Session, questId: string): Promise<void> {
  for (const [id8, grill] of session.grills) {
    if (!questId.startsWith(id8)) continue;
    session.grills.delete(id8);
    for (const messageId of grill.messages.values()) {
      await ignoreFailure(session.bot.api.editMessageReplyMarkup(session.chatId, messageId), session.warn);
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
  const worktree = await session.worktrees.callback(data.split(":"));
  if (worktree !== undefined) return worktree;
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

interface Incoming {
  text: string;
  messageId: number;
  isPrivate: boolean;
  repliedText: string;
  reply: (text: string) => Promise<void>;
}

async function onCommand(session: Session, locale: string, incoming: Incoming, command: TelegramCommand): Promise<void> {
  const origin = { isPrivate: incoming.isPrivate, messageId: incoming.messageId };
  const fail = (err: unknown): Promise<void> => incoming.reply(errorText(err));
  if (command.kind === "models" || command.kind === "login") {
    await session.accounts.command(command, origin).catch(fail);
  } else if (command.kind === "logs") {
    await sendLog(session, command.id).catch(fail);
  } else if (command.kind === "worktrees") {
    await session.worktrees.list(command.id.slice(0, 8)).catch(fail);
  } else if (command.kind === "worktree") {
    await session.worktrees.switchTo(command.id.slice(0, 8), command.target).catch(fail);
  } else {
    await showTyping(session);
    const sender = { actor: `telegram:${String(session.chatId)}`, key: `telegram:${String(session.chatId)}:${String(incoming.messageId)}` };
    await sendHtml(session, await run(command, session.control, locale, sender).catch(errorText));
  }
}

async function onMessage(session: Session, locale: string, incoming: Incoming): Promise<void> {
  const command = parseTelegramCommand(incoming.text);
  if (command !== undefined) {
    await onCommand(session, locale, incoming, command);
    return;
  }
  const origin = { isPrivate: incoming.isPrivate, messageId: incoming.messageId };
  const handled = await session.accounts.text(incoming.text, origin).catch(async (err: unknown) => {
    await incoming.reply(errorText(err));
    return true;
  });
  if (handled) return;
  const custom = CUSTOM_PROMPT.exec(incoming.repliedText);
  if (custom?.[1] !== undefined) {
    await incoming.reply(await onCustomAnswer(session, custom[1], Number(custom[2]), incoming.text));
    return;
  }
  const prefix = /^\[([0-9a-f]{8})\]/.exec(incoming.repliedText)?.[1];
  if (prefix === undefined) return;
  await showTyping(session);
  await sendHtml(session, await session.control.say("reply", prefix, incoming.text).catch(errorText));
}

interface NotifierOptions {
  token: string;
  chatId: number;
  locale: string;
  control: ChatBackend;
  accounts: ProviderAuthPort;
  warn: (message: string) => void;
}

function actionLabels(vi: boolean): Record<TelegramAction, string> {
  return vi
    ? { approve: "Duyệt", reject: "Từ chối", stop: "Dừng", accept: "Chấp nhận gợi ý", retry: "Thử lại" }
    : { approve: "Approve", reject: "Reject", stop: "Stop", accept: "Accept recommendations", retry: "Retry" };
}

function newSession(bot: Bot, opts: NotifierOptions, label: Record<TelegramAction, string>): Session {
  const vi = opts.locale === "vi";
  const session: Session = {
    bot,
    chatId: opts.chatId,
    control: opts.control,
    locale: opts.locale,
    warn: opts.warn,
    accounts: createAccountsUi({
      accounts: opts.accounts,
      locale: opts.locale,
      warn: opts.warn,
      send: async (text, markup) => {
        await sendHtml(session, text, markup === undefined ? {} : { reply_markup: markup });
      },
      remove: async (messageId) => {
        await bot.api.deleteMessage(opts.chatId, messageId);
      },
    }),
    worktrees: createWorktreeUi({
      control: opts.control,
      confirmLabel: vi ? "Xác nhận" : "Confirm",
      send: async (text, markup) => {
        await sendHtml(session, text, markup === undefined ? {} : { reply_markup: markup });
      },
    }),
    labels: {
      accept: label.accept,
      stop: label.stop,
      custom: vi ? "Nhập câu trả lời khác" : "Type your own answer",
      recommended: vi ? "gợi ý" : "recommended",
    },
    grills: new Map(),
    live: new Map(),
  };
  return session;
}

function wireHandlers(bot: Bot, session: Session, opts: NotifierOptions): void {
  bot.catch((err: unknown) => {
    opts.warn(errorText(err));
  });

  bot.on("callback_query:data", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const isPrivate = ctx.chat?.type === "private";
    const reply = await session.accounts
      .callback(ctx.callbackQuery.data.split(":"), isPrivate)
      .then((r) => r ?? onCallback(session, ctx.callbackQuery.data))
      .catch(errorText);
    if (reply === undefined) return;
    await ctx.answerCallbackQuery(reply === "" ? {} : { text: reply.slice(0, 190) });
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    await onMessage(session, opts.locale, {
      text: ctx.msg.text,
      messageId: ctx.msg.message_id,
      isPrivate: ctx.chat.type === "private",
      repliedText: ctx.msg.reply_to_message?.text ?? "",
      reply: async (text) => {
        await ctx.reply(text);
      },
    });
  });
}

async function progressMessage(
  session: Session,
  questId: string,
  update: { head: string; lines: string[]; live: LiveStatus },
): Promise<void> {
  const { head, lines, live } = update;
  const { bot, chatId } = session;
  const existing = session.live.get(questId);
  const state: LiveState = { head, lines, page: existing?.state.page ?? 0, working: live.working, agent: live.agent };
  const view = renderProgress(questId.slice(0, 8), state, session.locale);
  const options = { parse_mode: "HTML" as const, reply_markup: view.keyboard };
  if (existing !== undefined) {
    existing.state = state;
    const edited = await bot.api.editMessageText(chatId, existing.messageId, view.text, options).then(
      () => true,
      (err: unknown) => errorText(err).includes("not modified"),
    );
    if (edited) return;
  }
  const sent = await bot.api.sendMessage(chatId, view.text, options);
  session.live.set(questId, { messageId: sent.message_id, state, questId });
}

async function notifyEvent(session: Session, label: Record<TelegramAction, string>, e: NotifyEvent): Promise<void> {
  const id8 = e.questId.slice(0, 8);
  const grill = e.kind === "question" ? startGrill(e.questId, e.text) : undefined;
  if (grill !== undefined) {
    await closeGrills(session, e.questId);
    session.grills.set(id8, grill);
    await sendHtml(session, eventCard({ ...e, text: "" }, session.locale));
    await askNext(session, id8, grill);
    return;
  }
  const kb = new InlineKeyboard();
  for (const a of e.actions ?? []) kb.text(Object.entries(label).find(([key]) => key === a)?.[1] ?? a, `act:${a}:${e.questId}`);
  await sendHtml(session, eventCard(e, session.locale), (e.actions?.length ?? 0) > 0 ? { reply_markup: kb } : {});
}

export function createTelegramNotifier(opts: NotifierOptions): TelegramNotifier {
  const bot = new Bot(opts.token);
  const label = actionLabels(opts.locale === "vi");
  const session = newSession(bot, opts, label);
  wireHandlers(bot, session, opts);
  const typingLoop = createTypingLoop(async () => {
    await bot.api.sendChatAction(opts.chatId, "typing");
  }, opts.warn);

  return {
    notify: (e) => notifyEvent(session, label, e),
    progress: (questId, head, lines, live) => progressMessage(session, questId, { head, lines, live }),
    typing(questId, on) {
      typingLoop.set(questId, on);
    },
    start() {
      void ignoreFailure(bot.api.setMyCommands([...COMMAND_MENU]), opts.warn);
      void bot.start();
    },
    async stop() {
      typingLoop.stop();
      await bot.stop();
    },
  };
}
