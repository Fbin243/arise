import type { TelegramNotifier } from "@arise/adapters";
import type { ChangeBroadcaster } from "./cdc.js";
import type { Engine } from "./engine.js";
import { showQuest } from "./telegram-control.js";

const DEBOUNCE_MS = 2000;

function questIdsOf(engine: Engine, changes: { entity: string; entity_id: string }[]): Set<string> {
  const ids = new Set<string>();
  for (const c of changes) {
    if (c.entity === "quests") ids.add(c.entity_id);
    else if (c.entity === "quest_events") {
      const row = engine.store.db.prepare("SELECT quest_id FROM quest_events WHERE id = ?").get(c.entity_id) as
        { quest_id: string } | undefined;
      if (row !== undefined) ids.add(row.quest_id);
    }
  }
  return ids;
}

export function startTelegramProgress(engine: Engine, cdc: ChangeBroadcaster, telegram: TelegramNotifier): () => void {
  const timers = new Map<string, NodeJS.Timeout>();
  const flush = (id: string): void => {
    timers.delete(id);
    void telegram.progress(id, showQuest(engine, id)).catch(() => undefined);
  };
  const unsubscribe = cdc.subscribe((changes) => {
    for (const id of questIdsOf(engine, changes)) {
      if (!timers.has(id))
        timers.set(
          id,
          setTimeout(() => flush(id), DEBOUNCE_MS),
        );
    }
  });
  return () => {
    unsubscribe();
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
  };
}
