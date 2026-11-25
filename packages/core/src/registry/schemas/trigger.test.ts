import { expect, test } from "bun:test";
import { TriggerSchema } from "./trigger.js";
import { WebhookSchema } from "./webhook.js";
import { WatcherFileSchema } from "./watcher.js";
import { WaitTriggersSchema } from "../action-options.js";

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

test("request event subscriptions and watcher declarations are reserved", () => {
  for (const name of ["request.received", "request.other", "request.*"]) {
    const call = { when: name, then: { uses: "event.emit", with: { event: "custom.x" } } };
    expect(TriggerSchema.safeParse(call).success).toBe(false);
    expect(TriggerSchema.safeParse({ ...call, when: ["custom.x", name] }).success).toBe(false);
    expect(WaitTriggersSchema.safeParse([call]).success).toBe(false);
    expect(WebhookSchema.safeParse({ then: [call] }).success).toBe(false);
    expect(WatcherFileSchema.safeParse({ run: "w.py", emits: [name] }).success).toBe(false);
  }
});
