import { type QueryClient, useQueryClient } from "@tanstack/react-query";

export function refreshExtensions(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: ["integrations"] });
  void qc.invalidateQueries({ queryKey: ["packs"], predicate: (query) => query.queryKey[1] !== "outdated" });
}

export function useRefreshExtensions(): () => void {
  const qc = useQueryClient();
  return () => refreshExtensions(qc);
}
