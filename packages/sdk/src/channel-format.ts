import type { NotifyEvent } from "./port-types.js";

const VI: Record<string, string> = {
  needs_human: "Cần bạn xử lý (penalty zone). Trả lời tin nhắn này để tiếp tục",
  cleared: "Quest cleared",
  "quest.completed": "Quest cleared",
  failed: "Quest thất bại",
  info: "Thông báo",
  question: "Cần bạn trả lời (trả lời tin nhắn này hoặc bấm Chấp nhận gợi ý)",
  review: "Cần bạn duyệt (trả lời tin nhắn này để yêu cầu sửa)",
};

const EN: Record<string, string> = {
  needs_human: "Needs you (penalty zone). Reply to this message to resume",
  cleared: "Quest cleared",
  "quest.completed": "Quest cleared",
  failed: "Quest failed",
  info: "Info",
  question: "Needs your answers (reply to this message or accept the recommendations)",
  review: "Ready for your approval (reply to this message to request changes)",
};

export function notifyLabel(e: Pick<NotifyEvent, "kind" | "title">, locale: string): string {
  return e.title ?? (locale === "vi" ? VI : EN)[e.kind] ?? e.kind;
}

export function formatMessage(e: NotifyEvent, locale: string): string {
  return `[${e.questId.slice(0, 8)}] ${notifyLabel(e, locale)}\n${e.text}`;
}
