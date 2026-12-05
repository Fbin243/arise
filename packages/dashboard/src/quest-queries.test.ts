import { expect, jest, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { http, setHttpClient } from "./api";
import { quest } from "./pages/quest-detail-fixture";
import { questDetailOptions } from "./quest-queries";

test.each([
  { failure: "a network rejection", response: () => Promise.reject(new TypeError("Failed to fetch")) },
  { failure: "an HTTP 503", response: async () => Response.json({ error: "unavailable" }, { status: 503 }) },
])("quest detail recovers from $failure with the default backoff", async ({ response }) => {
  const originalHttp = http();
  const client = new QueryClient();
  let requests = 0;
  setHttpClient(createApiClient("http://quest.test", async () => {
    requests += 1;
    return requests <= 3 ? response() : Response.json(quest);
  }));

  jest.useFakeTimers();
  const observer = new QueryObserver(client, questDetailOptions(quest.id));
  let update = Promise.withResolvers<void>();
  const unsubscribe = observer.subscribe((result) => {
    if (result.failureCount > 0 || !result.isPending) update.resolve();
  });
  try {
    for (const [index, delay] of [1_000, 2_000, 4_000].entries()) {
      await update.promise;
      expect(observer.getCurrentResult()).toMatchObject({ failureCount: index + 1, status: "pending" });
      update = Promise.withResolvers<void>();
      jest.advanceTimersByTime(delay - 1);
      expect(requests).toBe(index + 1);
      jest.advanceTimersByTime(1);
    }
    await update.promise;
    expect(requests).toBe(4);
    expect(observer.getCurrentResult()).toMatchObject({ status: "success", data: quest });
  } finally {
    unsubscribe();
    client.clear();
    jest.useRealTimers();
    setHttpClient(originalHttp);
  }
});
