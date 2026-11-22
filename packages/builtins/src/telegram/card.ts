import { notifyLabel } from "@arise/sdk";
import type { NotifyEvent } from "@arise/sdk";

const ICON: Record<string, string> = {
  needs_human: "🟠",
  cleared: "🟢",
  "quest.completed": "🟢",
  failed: "🔴",
  info: "⚪",
  question: "🟣",
  review: "🟡",
};

const RULE = "━━━━━━━━━━━━━━";

export function eventCard(e: NotifyEvent, locale: string): string {
  const head = `[${e.questId.slice(0, 8)}] ${ICON[e.kind] ?? "⚪"} **${notifyLabel(e, locale)}**`;
  return e.text.trim() === "" ? head : `${head}\n${RULE}\n${e.text.trim()}`;
}
