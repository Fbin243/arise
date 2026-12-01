import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { versionDisplay } from "./version-model";
import { authFailure } from "./upgrade-model";

export const VERSION_KEY = ["version"] as const;

export function useVersion() {
  const query = useQuery({
    queryKey: VERSION_KEY,
    queryFn: api.version,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: (count, error) => !authFailure(error) && count < 1,
  });
  return { identity: query.data, display: versionDisplay(query.data?.productVersion, query.isError) };
}
