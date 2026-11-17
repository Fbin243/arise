import type { NotifyEvent } from "./ports.js";

const VI: Record<NotifyEvent["kind"], string> = {
  needs_human: "Cần bạn xử lý (penalty zone). Trả lời tin nhắn này để tiếp tục",
  pr_opened: "Đã mở PR",
  cleared: "Quest cleared",
  failed: "Quest thất bại",
  post_merge_failed: "Deploy sau merge lỗi, đã mở revert PR",
  info: "Thông báo",
  plan_questions: "Bellion cần bạn trả lời (trả lời tin nhắn này hoặc bấm Chấp nhận gợi ý)",
  plan_ready: "Plan đã sẵn sàng, cần bạn duyệt (trả lời tin nhắn này để yêu cầu sửa)",
};

const EN: Record<NotifyEvent["kind"], string> = {
  needs_human: "Needs you (penalty zone). Reply to this message to resume",
  pr_opened: "PR opened",
  cleared: "Quest cleared",
  failed: "Quest failed",
  post_merge_failed: "Post-merge deploy failed, revert PR opened",
  info: "Info",
  plan_questions: "Bellion has questions (reply to this message or accept the recommendations)",
  plan_ready: "Plan ready for approval (reply to this message to request changes)",
};

export function notifyLabel(kind: NotifyEvent["kind"], locale: string): string {
  return (locale === "vi" ? VI : EN)[kind];
}

export function formatMessage(e: NotifyEvent, locale: string): string {
  const table = locale === "vi" ? VI : EN;
  return `[${e.questId.slice(0, 8)}] ${table[e.kind]}\n${e.text}`;
}
