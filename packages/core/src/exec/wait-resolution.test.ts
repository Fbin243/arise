import { expect, test } from "bun:test";
import { Store } from "../store/index.js";
import { offerWaitResolution } from "./wait-resolution.js";

test("a resolution cannot select an unscoped or forged attempt target", () => {
  const store = new Store();
  expect(() => offerWaitResolution(store, { token: "forged", triggerId: "global", eventId: "e" }, "success")).toThrow("attempt-bound");
  expect(store.jobs.due(Date.now())).toEqual([]);
  store.close();
});
