import { useEffect, useMemo } from "react";
import { useRefreshWorkdir } from "./use-workdir";
import { parentOf } from "./tree-model";

export function useWorkdirWatch(id: string, dirs: readonly string[], enabled: boolean): void {
  const refresh = useRefreshWorkdir(id);
  const query = useMemo(() => new URLSearchParams({ dirs: [...new Set(dirs)].slice(0, 64).join("\n") }).toString(), [dirs]);
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/quests/${encodeURIComponent(id)}/workdir/watch?${query}`);
    const changed = () => { if (!document.hidden) void refresh(); };
    const fallback = setInterval(changed, 15_000);
    source.addEventListener("change", changed);
    source.addEventListener("fallback", () => source.close());
    return () => { source.close(); clearInterval(fallback); };
  }, [id, query, enabled, refresh]);
}

export function watchDirectories(paths: readonly string[]): string[] {
  return [...new Set(["", ...paths.map(parentOf)])].slice(0, 64);
}
