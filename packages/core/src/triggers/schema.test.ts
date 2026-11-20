import { expect, test } from "bun:test";
import { TriggerSchema, WatcherFileSchema } from "./schema.js";

test("parses a trigger and a watcher file", () => {
  const trigger = TriggerSchema.parse({
    id: "vip",
    when: ["custom.a", "custom.b"],
    if: { priority: "high" },
    then: { uses: "pipeline.start", with: { pipeline: "p" } },
  });
  expect(trigger.when).toEqual(["custom.a", "custom.b"]);
  expect(trigger.then.uses).toBe("pipeline.start");
  const watcher = WatcherFileSchema.parse({ id: "tick", run: "scripts/tick.py", emits: ["custom.a"], every: "2m" });
  expect(watcher.emits).toEqual(["custom.a"]);
  expect(watcher.enabled).toBe(true);
});
