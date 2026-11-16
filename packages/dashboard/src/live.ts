import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

export function useLiveUpdates(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const es = new EventSource("/api/events");
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ["quests"] });
      void qc.invalidateQueries({ queryKey: ["quest"] });
    };
    es.addEventListener("change", refresh);
    return () => es.close();
  }, [qc]);
}
