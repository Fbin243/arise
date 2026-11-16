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
