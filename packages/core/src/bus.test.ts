import { expect, test } from "bun:test";
import { EventBus, repoScope } from "./bus.js";
import { Store } from "./store/index.js";

test("stores events without notifying until publish, and dedupes by key", () => {
  const bus = new EventBus(new Store());
  const seen: string[] = [];
  const off = bus.on("custom.a", (e) => void seen.push(`a:${e.name}`));
  bus.on("*", (e) => void seen.push(`*:${e.name}`));
  const event = bus.emit("custom.a", { n: 1 }, { key: "k", source: "test" });
  expect(event?.source).toBe("test");
  expect(seen).toEqual([]);
  expect(bus.publish(event ?? { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 })).toEqual([]);
  expect(bus.emit("custom.a", { n: 2 }, { key: "k" })).toBeUndefined();
  expect(seen).toEqual(["a:custom.a", "*:custom.a"]);
  off();
  const second = bus.emit("custom.a", {});
  if (second !== undefined) bus.publish(second);
  expect(seen.filter((s) => s.startsWith("a:"))).toHaveLength(1);
});

test("labels keyed events without changing the payload, publishing duplicates, or overwriting an existing label", () => {
  const store = new Store();
  const bus = new EventBus(store);
  const published: string[] = [];
  bus.afterEmit = (event) => {
    published.push(event.id);
    if (event.key === "job:2") expect(store.eventKeys("custom.a", "job:", ["second"])).toEqual(["job:2"]);
  };
  const first = bus.emit("custom.a", { value: 1 }, { key: "job:1" });
  expect(bus.emit("custom.a", { value: 2 }, { key: "job:1", keyLabel: "first" })).toBeUndefined();
  expect(bus.emit("custom.a", {}, { key: "job:1", keyLabel: "ignored" })).toBeUndefined();
  const second = bus.emit("custom.a", {}, { key: "job:2", keyLabel: "second" });
  expect(store.events.byKey("custom.a", "job:1")?.payload).toEqual({ value: 1 });
  expect(store.eventKeys("custom.a", "job:", ["first"])).toEqual(["job:1"]);
  expect(store.eventKeys("custom.a", "job:", ["ignored"])).toEqual([]);
  if (first === undefined || second === undefined) throw new Error("missing keyed events");
  expect(published).toEqual([first.id, second.id]);
  store.close();
});

test("validates payloads and records a failing listener as an error to retry", () => {
  const bus = new EventBus(new Store());
  bus.validate = (name) => (name === "custom.bad" ? "nope" : null);
  expect(() => bus.emit("custom.bad", {})).toThrow("event custom.bad: nope");
  bus.on("custom.ok", () => {
    throw new Error("listener");
  });
  const event = bus.emit("custom.ok", {});
  expect(event).toBeDefined();
  const errors = bus.publish(event ?? { id: "", name: "", key: null, payload: {}, source: "", createdAt: 0 });
  expect(errors.map((e) => e.message)).toEqual(["listener"]);
  expect(bus.listenerErrors).toBe(1);
});

test("hands the producing repo to the validator and leaves unscoped emits unscoped", () => {
  const bus = new EventBus(new Store());
  const seen: Array<string | undefined> = [];
  bus.validate = (_name, _payload, repoId) => {
    seen.push(repoId);
    return null;
  };
  bus.emit("custom.a", {});
  bus.emit("custom.a", {}, { repoId: "r1" });
  bus.emit("custom.a", {}, repoScope(null));
  bus.emit("custom.a", {}, repoScope("r2"));
  expect(seen).toEqual([undefined, "r1", undefined, "r2"]);
});

test("reserves routing events even when an application validator accepts everything", () => {
  const store = new Store();
  const bus = new EventBus(store);
  const sources: Array<string | undefined> = [];
  bus.validate = (_name, _payload, _repo, source) => {
    sources.push(source);
    return null;
  };
  const payload = { source: "cli", text: "x" };
  expect(() => bus.emit("request.received", payload)).toThrow("reserved");
  expect(() => bus.emit("quest.routed", {}, { source: "script" })).toThrow("reserved");
  expect(() => bus.emit("request.received", {}, { source: "ingress:http" })).toThrow("source");
  const first = bus.emit("request.received", payload, { source: "ingress:cli", key: "once" });
  expect(first?.name).toBe("request.received");
  expect(bus.emit("request.received", payload, { source: "ingress:cli", key: "once" })).toBeUndefined();
  expect(sources).toEqual(["ingress:cli", "ingress:cli"]);
  store.close();
});

test("routing events dedupe and roll back together across nested transactions", () => {
  const store = new Store();
  const bus = new EventBus(store);
  const flushed: string[] = [];
  bus.afterEmit = (event) => {
    flushed.push(event.name);
  };
  store.afterTx = () => {
    flushed.push("committed");
  };
  store.withTx(() => {
    const request = bus.emit("request.received", { source: "cli", text: "hello" }, { source: "ingress:cli", key: "success" });
    if (request === undefined) throw new Error("missing request");
    store.withTx(() => {
      bus.emit(
        "quest.routed",
        {
          questId: "q",
          pipeline: "p",
          route: { by: "explicit", rule: "p", request: request.id },
        },
        { source: "ingress:cli", key: "success" },
      );
    });
    expect(flushed).toEqual([]);
  });
  expect(flushed).toEqual(["committed"]);
  expect(store.events.bus(["request.received", "quest.routed"], 0)).toHaveLength(2);
  expect(() =>
    store.withTx(() => {
      bus.emit("request.received", { source: "cli", text: "hello" }, { source: "ingress:cli", key: "rollback" });
      store.withTx(() => {
        bus.emit("request.rejected", { request: "e", error: "no route", suggestions: [] }, { source: "ingress:cli", key: "rollback" });
        throw new Error("abort");
      });
    }),
  ).toThrow("abort");
  expect(store.events.bus(["request.received", "quest.routed", "request.rejected"], 0)).toHaveLength(2);
  expect(flushed).toEqual(["committed"]);
  store.close();
});

test("emit honours a caller supplied event id", () => {
  const store = new Store();
  const bus = new EventBus(store);
  expect(bus.emit("custom.a", {}, { id: "given", source: "t" })?.id).toBe("given");
  store.close();
});
