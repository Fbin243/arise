import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { connectLive } from "./live";

test("form notices during an older quest read get one trailing refresh", async () => {
  const source = new EventTarget();
  class TestSource {
    addEventListener = source.addEventListener.bind(source);
    close() {}
  }
  const document = new EventTarget();
  const restore = Object.entries({ EventSource: TestSource, document }).map(([key, value]) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return () => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    };
  });
  const currentRead = Promise.withResolvers<string>();
  const refreshed = Promise.withResolvers<string>();
  const client = new QueryClient();
  const batches: (() => void)[] = [];
  const stop = connectLive(client, {
    now: () => 0,
    later(run, delay) {
      if (delay === 50) batches.push(run);
      const timer = setTimeout(run, delay);
      clearTimeout(timer);
      return timer;
    },
    cancel: clearTimeout,
  });
  let reads = 0;
  const detail = new QueryObserver(client, {
    queryKey: ["quest", "paint"],
    queryFn: () => ++reads === 1 ? currentRead.promise : Promise.resolve("Waiting for you"),
  });
  const off = detail.subscribe(({ data }) => {
    if (data === "Waiting for you") refreshed.resolve(data);
  });
  try {
    const data = '[{"entity":"runtime_forms","entity_id":"paint","questId":"paint"}]';
    for (const notice of [data, data]) {
      source.dispatchEvent(new MessageEvent("change", { data: notice }));
      batches.shift()?.();
    }
    expect(reads).toBe(1);
    currentRead.resolve("Working");
    expect(await refreshed.promise).toBe("Waiting for you");
    expect(reads).toBe(2);
  } finally {
    currentRead.resolve("Working");
    off();
    stop();
    client.clear();
    for (const restoreOriginal of restore) restoreOriginal();
  }
});
