import type { Quest } from "./api";
import { formatDuration } from "./lanes";

export const STALL_AFTER_MS = 10 * 60_000;

type AlertSource = Pick<Quest, "id" | "title" | "status" | "lane" | "activity" | "needsHumanReason" | "updatedAt" | "startedAt">;

export interface QuestAlert {
  key: string;
  questId: string;
  title: string;
  text: string;
}

const userWaits = new Set(["awaiting_approval", "awaiting_answers", "awaiting_plan"]);

function needsYou(quest: AlertSource): string {
  if (quest.status === "awaiting_approval") return "Waiting for your approval";
  if (quest.status === "awaiting_answers") return "Waiting for your answers";
  if (quest.status === "awaiting_plan") return "Waiting for your plan approval";
  if (quest.needsHumanReason) return `Needs you: ${quest.needsHumanReason}`;
  return "Waiting for your action";
}

function stalled(quest: AlertSource, quiet: number): string | null {
  const span = formatDuration(quiet);
  switch (quest.status) {
    case "waiting":
      return `Waiting for events with no response for ${span}`;
    case "retrying":
      return `Still retrying after ${span}`;
    case "paused":
      return `Paused for ${span}`;
    case "idle":
      return quest.startedAt === null ? null : `No progress for ${span}`;
    default:
      return null;
  }
}

export function alertOf(quest: AlertSource, now: number): QuestAlert | null {
  if (quest.lane === "done" || quest.lane === "terminated") return null;
  const base = { questId: quest.id, title: quest.title };
  if (quest.lane === "needs_you" || userWaits.has(quest.status)) {
    return { ...base, key: `${quest.id}:${quest.status}:${quest.needsHumanReason ?? ""}`, text: needsYou(quest) };
  }
  const quiet = now - quest.updatedAt;
  if (quiet < STALL_AFTER_MS) return null;
  const text = stalled(quest, quiet);
  return text === null ? null : { ...base, key: `${quest.id}:${quest.status}:${quest.updatedAt}`, text };
}

export function newAlerts(quests: readonly AlertSource[], now: number, seen: Set<string>): QuestAlert[] {
  const fresh: QuestAlert[] = [];
  const current = new Set<string>();
  for (const quest of quests) {
    const alert = alertOf(quest, now);
    if (alert === null) continue;
    current.add(alert.key);
    if (!seen.has(alert.key)) fresh.push(alert);
  }
  for (const key of seen) if (!current.has(key)) seen.delete(key);
  for (const key of current) seen.add(key);
  return fresh;
}
