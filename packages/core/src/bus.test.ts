import { expect, test } from "bun:test";
import { EventBus } from "./bus.js";
import { Store } from "./store/index.js";

test("stores events, notifies named and wildcard listeners and dedupes by key", () => {
  const bus = new EventBus(new Store());
  const seen: string[] = [];
  const off = bus.on("custom.a", (e) => void seen.push(`a:${e.name}`));
  bus.on("*", (e) => void seen.push(`*:${e.name}`));
  expect(bus.emit("custom.a", { n: 1 }, { key: "k", source: "test" })?.source).toBe("test");
  expect(bus.emit("custom.a", { n: 2 }, { key: "k" })).toBeUndefined();
  expect(seen).toEqual(["a:custom.a", "*:custom.a"]);
  off();
  bus.emit("custom.a", {});
  expect(seen.filter((s) => s.startsWith("a:"))).toHaveLength(1);
});

test("validates payloads and survives a failing listener", () => {
  const bus = new EventBus(new Store());
  bus.validate = (name) => (name === "custom.bad" ? "nope" : null);
  expect(() => bus.emit("custom.bad", {})).toThrow("event custom.bad: nope");
  bus.on("custom.ok", () => {
    throw new Error("listener");
  });
  expect(bus.emit("custom.ok", {})).toBeDefined();
  expect(bus.listenerErrors).toBe(1);
});
