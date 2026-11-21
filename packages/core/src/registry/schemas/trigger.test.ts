import { expect, test } from "bun:test";
import { TriggerSchema } from "./trigger.js";

test("triggers take event names, an optional if, and then", () => {
  expect(TriggerSchema.parse({ when: "custom.x", ["then"]: { uses: "pipeline.start", with: { pipeline: "p" } } }).enabled).toBe(true);
  expect(
    TriggerSchema.safeParse({ when: "custom.x", if: "event.n + 1 == 2", ["then"]: { uses: "event.emit", with: { event: "y" } } }).success,
  ).toBe(false);
  expect(
    TriggerSchema.safeParse({
      when: "custom.x",
      match: { a: 1 },
      if: "event.a == 1",
      ["then"]: { uses: "event.emit", with: { event: "y" } },
    }).success,
  ).toBe(false);
});
