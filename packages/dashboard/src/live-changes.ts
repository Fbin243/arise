import { isRecord } from "./json";

export const reconcileKeys: string[][] = [["quests"], ["quest"], ["timeline"], ["transcript"], ["watches"]];

export function changeKeys(data: string): string[][] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return reconcileKeys;
  }
  if (!Array.isArray(parsed)) return reconcileKeys;
  const keys = new Map<string, string[]>();
  const add = (key: string[]) => { keys.set(JSON.stringify(key), key); };
  for (const change of parsed) {
    if (!isRecord(change) || typeof change["entity"] !== "string") return reconcileKeys;
    const entity = change["entity"];
    const questId = change["questId"] ?? (entity === "quests" ? change["entity_id"] : null);
    if (typeof questId === "string") {
      add(["quests"]);
      for (const key of ["quest", "timeline", "transcript"]) add([key, questId]);
    } else if (entity === "quest_events" || entity === "step_transitions") {
      for (const key of ["quests", "quest", "timeline", "transcript"]) add([key]);
    }
    if (entity === "watch_instances" || entity === "watch_runs") add(["watches"]);
  }
  return [...keys.values()];
}
