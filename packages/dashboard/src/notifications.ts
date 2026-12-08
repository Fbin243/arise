import type { QuestAlert } from "./quest-alerts";

export interface Notification extends QuestAlert {
  createdAt: number;
  read: boolean;
}

const KEY = "arise.quest-notifications";

function isNotification(value: unknown): value is Notification {
  if (typeof value !== "object" || value === null) return false;
  return "key" in value && typeof value.key === "string"
    && "questId" in value && typeof value.questId === "string"
    && "title" in value && typeof value.title === "string"
    && "text" in value && typeof value.text === "string"
    && "createdAt" in value && typeof value.createdAt === "number"
    && "read" in value && typeof value.read === "boolean";
}

export function loadNotifications(): Notification[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter(isNotification) : [];
  } catch {
    return [];
  }
}

export function saveNotifications(items: readonly Notification[]): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}
