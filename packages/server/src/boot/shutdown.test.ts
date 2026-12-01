import { expect, test } from "bun:test";
import { SHUTDOWN_GRACE_MS } from "../app/quest-service.js";
import { SHUTDOWN_BUDGET_MS, stopWithin } from "./shutdown.js";

test("the process-level stop budget outlasts the quiesce grace it wraps", () => {
  expect(SHUTDOWN_BUDGET_MS).toBeGreaterThan(SHUTDOWN_GRACE_MS);
});

test("a stop that finishes in time reports success and one that hangs reports failure", async () => {
  expect(await stopWithin(() => Promise.resolve(), 100)).toBe(true);
  expect(await stopWithin(() => new Promise<void>(() => undefined), 30)).toBe(false);
});
