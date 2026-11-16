import { notifyLabel, type NotifyEvent } from "@arise/core";

const ICON: Record<NotifyEvent["kind"], string> = {
  needs_human: "🟠",
  pr_opened: "🔵",
  cleared: "🟢",
  failed: "🔴",
  post_merge_failed: "🔴",
  info: "⚪",
  plan_questions: "🟣",
  plan_ready: "🟡",
};

const RULE = "━━━━━━━━━━━━━━";

export function eventCard(e: NotifyEvent, locale: string): string {
  const head = `[${e.questId.slice(0, 8)}] ${ICON[e.kind]} **${notifyLabel(e.kind, locale)}**`;
  return e.text.trim() === "" ? head : `${head}\n${RULE}\n${e.text.trim()}`;
}
