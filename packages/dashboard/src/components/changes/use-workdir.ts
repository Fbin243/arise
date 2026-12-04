import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { type ContentRev, type DiffOptions, type TreeEntry, type TreeView, workdirApi } from "../../workdir-api";

const LIVE_MS = 3000;

export function workdirKey(id: string): readonly unknown[] {
  return ["workdir", id];
}

export function useWorkdirChanges(id: string, live: boolean) {
  return useQuery({
    queryKey: [...workdirKey(id), "changes"],
    queryFn: () => workdirApi.changes(id),
    refetchInterval: live ? LIVE_MS : false,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
}

export interface Listings {
  listings: ReadonlyMap<string, readonly TreeEntry[]>;
  truncated: string[];
  loading: boolean;
}

export function useWorkdirListings(id: string, dirs: readonly string[], enabled: boolean): Listings {
  const combine = useCallback(
    (results: { data?: TreeView | undefined; isPending: boolean; fetchStatus: string }[]): Listings => {
      const listings = new Map<string, readonly TreeEntry[]>();
      const truncated: string[] = [];
      for (const [index, result] of results.entries()) {
        const dir = dirs[index];
        if (dir === undefined || !result.data?.available) continue;
        listings.set(dir, result.data.entries);
        if (result.data.truncated) truncated.push(dir);
      }
      return { listings, truncated, loading: results.some((result) => result.isPending && result.fetchStatus !== "idle") };
    },
    [dirs],
  );
  const queries = useMemo(
    () =>
      dirs.map((dir) => ({
        queryKey: [...workdirKey(id), "tree", dir],
        queryFn: () => workdirApi.tree(id, dir),
        enabled,
        staleTime: 10_000,
      })),
    [dirs, id, enabled],
  );
  return useQueries({ queries, combine });
}

export function useWorkdirDiff(id: string, path: string | null, options: DiffOptions, live: boolean) {
  return useQuery({
    queryKey: [...workdirKey(id), "diff", path, options.from, options.context, options.ignoreWhitespace],
    queryFn: () => workdirApi.diff(id, path ?? "", options),
    enabled: path !== null,
    refetchInterval: live ? LIVE_MS : false,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
}

export function useWorkdirFile(id: string, path: string | null, rev: ContentRev) {
  return useQuery({
    queryKey: [...workdirKey(id), "file", path, rev],
    queryFn: () => workdirApi.file(id, path ?? "", rev),
    enabled: path !== null,
  });
}

export function useRefreshWorkdir(id: string): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: workdirKey(id) }), [client, id]);
}
