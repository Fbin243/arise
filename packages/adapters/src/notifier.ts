import { Bot, InlineKeyboard } from "grammy";
import type { NotifierPort, NotifyEvent } from "@arise/core";

const VI: Record<NotifyEvent["kind"], string> = {
  needs_human: "Cần bạn xử lý (penalty zone)",
  pr_opened: "Đã mở PR",
  cleared: "Quest cleared",
  failed: "Quest thất bại",
  post_merge_failed: "Deploy sau merge lỗi, đã mở revert PR",
  info: "Thông báo",
  plan_questions: "Bellion cần bạn trả lời (trả lời tin nhắn này hoặc bấm Chấp nhận gợi ý)",
  plan_ready: "Plan đã sẵn sàng, cần bạn duyệt (trả lời tin nhắn này để yêu cầu sửa)",
};

const EN: Record<NotifyEvent["kind"], string> = {
  needs_human: "Needs you (penalty zone)",
  pr_opened: "PR opened",
  cleared: "Quest cleared",
  failed: "Quest failed",
  post_merge_failed: "Post-merge deploy failed, revert PR opened",
  info: "Info",
  plan_questions: "Bellion has questions (reply to this message or accept the recommendations)",
  plan_ready: "Plan ready for approval (reply to this message to request changes)",
};

export function formatMessage(e: NotifyEvent, locale: string): string {
  const table = locale === "vi" ? VI : EN;
  return `[${e.questId.slice(0, 8)}] ${table[e.kind]}\n${e.text}`;
}

export function createLogNotifier(log: (line: string) => void = (line) => process.stdout.write(`${line}\n`), locale = "en"): NotifierPort {
  return {
    notify(e) {
      log(formatMessage(e, locale));
      return Promise.resolve();
    },
  };
}

export function composeNotifiers(...list: NotifierPort[]): NotifierPort {
  return {
    async notify(e) {
      await Promise.allSettled(list.map((n) => n.notify(e)));
    },
  };
}

export type TelegramAction = "approve" | "reject" | "stop" | "accept";

const ACTIONS: readonly string[] = ["approve", "reject", "stop", "accept"];
const MAX_TEXT = 3500;

export interface TelegramNotifier extends NotifierPort {
  start(): void;
  stop(): Promise<void>;
}

export function createTelegramNotifier(opts: {
  token: string;
  chatId: number;
  locale: string;
  onAction: (questId: string, action: TelegramAction) => Promise<void>;
  onText?: (questPrefix: string, text: string) => Promise<void>;
}): TelegramNotifier {
  const bot = new Bot(opts.token);
  const label: Record<TelegramAction, string> =
    opts.locale === "vi"
      ? { approve: "Duyệt", reject: "Từ chối", stop: "Dừng", accept: "Chấp nhận gợi ý" }
      : { approve: "Approve", reject: "Reject", stop: "Stop", accept: "Accept recommendations" };

  bot.on("callback_query:data", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const [kind, action, questId] = ctx.callbackQuery.data.split(":");
    if (kind !== "act" || !action || !questId) return;
    if (!ACTIONS.includes(action)) return;
    await opts.onAction(questId, action as TelegramAction);
    await ctx.answerCallbackQuery({ text: label[action as TelegramAction] });
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.from.id !== opts.chatId || !opts.onText) return;
    const prefix = /^\[([0-9a-f]{8})\]/.exec(ctx.msg.reply_to_message?.text ?? "")?.[1];
    if (prefix === undefined) return;
    await opts.onText(prefix, ctx.msg.text).catch((err: unknown) => ctx.reply(err instanceof Error ? err.message : String(err)));
  });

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
    start() {
      void bot.start();
    },
    async stop() {
      await bot.stop();
    },
  };
}
