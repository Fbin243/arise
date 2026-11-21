import { expect, test } from "bun:test";
import { Store } from "./index.js";
import { Lifecycle } from "../lifecycle.js";

test("persists attempt bindings, prioritises failure and cleans scoped triggers only", () => {
  const store = new Store();
  const id = new Lifecycle(store).createQuest(null, "wait", "p");
  const binding = store.waits.create({ questId: id, stepId: "w", cursor: 4, watch: { uses: "demo.watch" } });
  expect(store.waits.get(binding.token)).toEqual(binding);
  expect(store.waits.forStep(id, "w")).toEqual(binding);
  expect(store.waits.forStep(id, "missing")).toBeUndefined();
  const success = store.events.add({ name: "custom.done", payload: {}, source: "test" });
  const fail = store.events.add({ name: "custom.failed", payload: {}, source: "test" });
  const later = store.events.add({ name: "custom.failed", payload: {}, source: "test" });
  store.waits.candidate({ token: binding.token, triggerId: "a", eventId: success?.id ?? "", outcome: "success" });
  store.waits.candidate({ token: binding.token, triggerId: "a", eventId: success?.id ?? "", outcome: "success" });
  store.waits.candidate({ token: binding.token, triggerId: "b", eventId: later?.id ?? "", outcome: "fail" });
  store.waits.candidate({ token: binding.token, triggerId: "b", eventId: fail?.id ?? "", outcome: "fail" });
  expect(store.waits.choice(binding.token)).toEqual({ eventId: fail?.id ?? "", outcome: "fail" });
  expect(store.waits.pending(binding.token)).toBe(false);
  store.waits.dropStep(id, "w");
  store.waits.dropStep(id, "w");
  expect(store.waits.get(binding.token)).toBeUndefined();
  expect(store.waits.choice(binding.token)).toBeUndefined();
  store.close();
});
