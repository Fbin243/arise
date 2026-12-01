import { useQuery, useQueryClient } from "@tanstack/react-query";
import { upgradeApi, type UpgradeChannel } from "./upgrade-api";
import { authFailure } from "./upgrade-model";

const checkKey = (channel: UpgradeChannel) => ["upgrade-check", channel] as const;

export function useUpgradeCheck(channel: UpgradeChannel) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: checkKey(channel),
    queryFn: () => upgradeApi.check(channel),
    staleTime: 6 * 60 * 60_000,
    retry: (count, error) => !authFailure(error) && count < 1,
  });
  const refresh = () =>
    client.fetchQuery({
      queryKey: checkKey(channel),
      queryFn: () => upgradeApi.check(channel, true),
      staleTime: 0,
      retry: false,
    });
  return { ...query, refresh };
}
