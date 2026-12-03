import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { subscribe } from "./sse";
import { changeKeys, reconcileKeys } from "./live-changes";

export function useLiveUpdates(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const pending = new Map<string, string[]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enqueue = (keys: string[][]) => {
      for (const key of keys) pending.set(JSON.stringify(key), key);
      if (timer !== undefined || pending.size === 0) return;
      timer = setTimeout(() => {
        timer = undefined;
        for (const key of pending.values()) {
          if (key.length > 1 && pending.has(JSON.stringify([key[0]]))) continue;
          void qc.invalidateQueries({ queryKey: key });
        }
        pending.clear();
      }, 50);
    };
    const change = subscribe("change", (data) => enqueue(changeKeys(data)));
    const ready = subscribe("ready", () => enqueue(reconcileKeys));
    return () => { change(); ready(); clearTimeout(timer); };
  }, [qc]);
}
