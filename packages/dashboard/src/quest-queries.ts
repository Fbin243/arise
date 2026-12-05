import { ApiError } from "@arise/client";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { isEventStreamReady, subscribeEventStream } from "./sse";

const freshness = { staleTime: 300_000, placeholderData: keepPreviousData };

export const questListOptions = queryOptions({
  ...freshness,
  queryKey: ["quests"],
  queryFn: api.quests,
  gcTime: 600_000,
});

export function questDetailOptions(id: string) {
  return queryOptions({
    ...freshness,
    queryKey: ["quest", id],
    queryFn: () => api.quest(id),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 3,
  });
}

export function useQuestFallback(): { refetchInterval: number | false; refetchIntervalInBackground: false } {
  const ready = useSyncExternalStore(subscribeEventStream, isEventStreamReady);
  return { refetchInterval: ready ? false : 45_000, refetchIntervalInBackground: false };
}
