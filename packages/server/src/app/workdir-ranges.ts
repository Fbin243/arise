import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";

export interface WorkdirRange {
  id: string;
  stepId: string;
  before: string;
  after: string;
  at: number;
}

export function workdirRanges(engine: QuestService, id: string): WorkdirRange[] {
  if (!engine.store.quests.get(id)) throw new HttpError(404, "not found");
  return engine.store.questEvents.list(id).flatMap((event) => {
    if (event.kind !== "workspace.range") return [];
    const value: unknown = JSON.parse(event.detail);
    if (typeof value !== "object" || value === null) return [];
    if (!("stepId" in value && "before" in value && "after" in value)) return [];
    if (typeof value.stepId !== "string" || typeof value.before !== "string" || typeof value.after !== "string") return [];
    return [{ id: event.id, stepId: value.stepId, before: value.before, after: value.after, at: event.ts }];
  });
}

export function workdirRange(engine: QuestService, id: string, range: string): WorkdirRange {
  const found = workdirRanges(engine, id).find((item) => item.id === range);
  if (!found) throw new HttpError(404, "step range unavailable");
  return found;
}
