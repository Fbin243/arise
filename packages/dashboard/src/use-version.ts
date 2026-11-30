import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { type VersionDisplay, versionDisplay } from "./version-model";

export const VERSION_KEY = ["version"] as const;

export function useVersion() {
  const query = useQuery({ queryKey: VERSION_KEY, queryFn: api.version, staleTime: 30_000, refetchInterval: 30_000 });
  const display: VersionDisplay = versionDisplay(query.data?.productVersion, query.isError);
  return { identity: query.data, display };
}
