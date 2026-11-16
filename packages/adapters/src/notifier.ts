import { Bot, InlineKeyboard } from "grammy";
import type { NotifierPort, NotifyEvent } from "@arise/core";

const VI: Record<NotifyEvent["kind"], string> = {
  needs_human: "Cần bạn xử lý (penalty zone)",
  pr_opened: "Đã mở PR",
  cleared: "Quest cleared",
  failed: "Quest thất bại",
  post_merge_failed: "Deploy sau merge lỗi, đã mở revert PR",
  info: "Thông báo",
};

const EN: Record<NotifyEvent["kind"], string> = {
  needs_human: "Needs you (penalty zone)",
  pr_opened: "PR opened",
  cleared: "Quest cleared",
  failed: "Quest failed",
  post_merge_failed: "Post-merge deploy failed, revert PR opened",
  info: "Info",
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

export type TelegramAction = "approve" | "reject" | "stop";

export interface TelegramNotifier extends NotifierPort {
  start(): void;
  stop(): Promise<void>;
}

export function createTelegramNotifier(opts: {
  token: string;
  chatId: number;
  locale: string;
  onAction: (questId: string, action: TelegramAction) => Promise<void>;
}): TelegramNotifier {
  const bot = new Bot(opts.token);
  const label: Record<TelegramAction, string> =
    opts.locale === "vi" ? { approve: "Duyệt", reject: "Từ chối", stop: "Dừng" } : { approve: "Approve", reject: "Reject", stop: "Stop" };

  bot.on("callback_query:data", async (ctx) => {
    if (ctx.from.id !== opts.chatId) return;
    const [kind, action, questId] = ctx.callbackQuery.data.split(":");
    if (kind !== "act" || !action || !questId) return;
    if (!["approve", "reject", "stop"].includes(action)) return;
    await opts.onAction(questId, action as TelegramAction);
    await ctx.answerCallbackQuery({ text: label[action as TelegramAction] });
  });

  return {
    async notify(e) {
      const kb = new InlineKeyboard();
      for (const a of e.actions ?? []) kb.text(label[a], `act:${a}:${e.questId}`);
      await bot.api.sendMessage(opts.chatId, formatMessage(e, opts.locale), (e.actions?.length ?? 0) > 0 ? { reply_markup: kb } : {});
    },
    start() {
      void bot.start();
    },
    async stop() {
      await bot.stop();
    },
  };
}
