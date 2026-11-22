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
