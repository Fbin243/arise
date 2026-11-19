import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { subscribe } from "./sse";

export function useLiveUpdates(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ["quests"] });
      void qc.invalidateQueries({ queryKey: ["quest"] });
      void qc.invalidateQueries({ queryKey: ["watches"] });
    };
    return subscribe("change", refresh);
  }, [qc]);
}
