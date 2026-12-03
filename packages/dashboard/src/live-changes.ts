import { isRecord } from "./json";

export const reconcileKeys: string[][] = [["quests"], ["quest"], ["timeline"], ["transcript"], ["watches"]];

const questDataEntities = new Set(["quest_facts", "quest_steps", "step_outputs", "step_state"]);

function keysFor(entity: string, change: Record<string, unknown>): string[][] {
  const questData = questDataEntities.has(entity);
  const owner = change["questId"] ?? (entity === "quests" || questData ? change["entity_id"] : null);
  const quest = typeof owner === "string" && owner !== "" ? [owner] : [];
  if (questData) return [["quests"], ["quest", ...quest]];
  if (entity === "costs") return [["quests"], ["quest", ...quest], ["timeline", ...quest]];
  if (quest.length > 0 || entity === "quests" || entity === "quest_events" || entity === "step_transitions") {
    return [["quests"], ["quest", ...quest], ["timeline", ...quest], ["transcript", ...quest]];
  }
  return [];
}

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
    for (const key of keysFor(entity, change)) add(key);
    if (entity === "watch_instances" || entity === "watch_runs") add(["watches"]);
  }
  return [...keys.values()];
}
