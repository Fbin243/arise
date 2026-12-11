import { useEffect } from "react";
import { type Query, type QueryClient, type QueryKey, useQueryClient } from "@tanstack/react-query";
import { isEventStreamReady, subscribe, subscribeEventStream } from "./sse";
import { changeMatcher, fallbackKey, questKey, reconcileKey } from "./live-changes";
import { liveClock, RefreshScheduler } from "./live-scheduler";

export const FALLBACK_MS = 45_000;

function questBatch(client: QueryClient, clock: typeof liveClock) {
  const pending = new Set<Query>();
  const trailing = new Set<Query>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = (query: Query) => client.invalidateQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false });
  const refreshAfterFetch = async (query: Query) => {
    trailing.add(query);
    await refresh(query);
    if (trailing.delete(query)) await refresh(query);
  };
  const request = (matches: (key: QueryKey) => boolean) => {
    for (const query of client.getQueryCache().getAll()) {
      if (questKey(query.queryKey) && matches(query.queryKey)) pending.add(query);
    }
    if (timer !== undefined || pending.size === 0) return;
    timer = clock.later(() => {
      timer = undefined;
      for (const query of pending) {
        if (trailing.has(query)) continue;
        if (query.state.fetchStatus === "fetching") void refreshAfterFetch(query);
        else void refresh(query);
      }
      pending.clear();
    }, 50);
  };
  const stop = () => {
    if (timer !== undefined) clock.cancel(timer);
    pending.clear();
    trailing.clear();
  };
  return { request, stop };
}

export function connectLive(client: QueryClient, clock = liveClock): () => void {
  const visible = () => document.visibilityState !== "hidden";
  const scheduler = new RefreshScheduler(client, visible, clock);
  const quests = questBatch(client, clock);
  const request = (matches: (key: QueryKey) => boolean) => {
    scheduler.request((key) => !questKey(key) && matches(key));
    quests.request(matches);
  };
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const armFallback = () => {
    if (fallback !== undefined) clock.cancel(fallback);
    fallback = undefined;
    if (!isEventStreamReady() && visible()) {
      fallback = clock.later(() => {
        scheduler.request(fallbackKey);
        armFallback();
      }, FALLBACK_MS);
    }
  };
  const visibility = () => {
    if (visible()) scheduler.resume();
    armFallback();
  };
  const change = subscribe("change", (data) => request(changeMatcher(data)));
  const connection = () => {
    armFallback();
    if (isEventStreamReady()) request(reconcileKey);
  };
  const state = subscribeEventStream(connection);
  connection();
  document.addEventListener("visibilitychange", visibility);
  return () => {
    state();
    change();
    if (fallback !== undefined) clock.cancel(fallback);
    document.removeEventListener("visibilitychange", visibility);
    scheduler.stop();
    quests.stop();
  };
}

export function useLiveUpdates(): void {
  const client = useQueryClient();
  useEffect(() => connectLive(client), [client]);
}
