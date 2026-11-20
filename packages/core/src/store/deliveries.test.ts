import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("claims a delivery id only once", () => {
  const store = new Store();
  expect(store.deliveries.claim("d1")).toBe(true);
  expect(store.deliveries.claim("d1")).toBe(false);
});

test("records, updates and lists webhook deliveries newest first", () => {
  const store = new Store();
  const first = store.webhookDeliveries.record("h", { status: "running", detail: "", events: 0, actions: 0 });
  store.webhookDeliveries.record("h", { status: "ok", detail: "two", events: 1, actions: 1 });
  store.webhookDeliveries.record("other", { status: "ok", detail: "x", events: 0, actions: 0 });
  store.webhookDeliveries.update(first, { status: "ok", detail: "one", events: 2, actions: 3 });
  const rows = store.webhookDeliveries.list("h", 10);
  expect(rows.map((r) => r.detail)).toEqual(["two", "one"]);
  expect(rows[1]).toMatchObject({ events: 2, actions: 3 });
  expect(store.webhookDeliveries.list("h", 1)).toHaveLength(1);
  expect(store.webhookDeliveries.get(first)).toMatchObject({ detail: "one" });
  expect(store.webhookDeliveries.get("none")).toBeUndefined();
});
