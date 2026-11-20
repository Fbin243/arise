import { expect, test } from "bun:test";
import { defineAction, outcome, z } from "@arise/sdk/plugin";
import { ActionRegistry, CORE_ACTIONS } from "./registry.js";

test("registers core actions and rejects duplicates and unknown capabilities", () => {
  const registry = new ActionRegistry();
  expect(CORE_ACTIONS.map((a) => a.id)).toEqual([
    "agent",
    "script",
    "wait",
    "approval",
    "channel.send",
    "event.emit",
    "facts.set",
    "pipeline.start",
    "cron.run",
  ]);
  expect(registry.has("agent")).toBe(true);
  expect(registry.must("agent").def.id).toBe("agent");
  expect(registry.schema().parse({ id: "n", uses: "facts.set", with: { values: { a: 1 } } })).toMatchObject({ uses: "facts.set" });
  expect(() => registry.register(defineAction({ id: "agent", options: z.object({}), run: async () => outcome("success") }))).toThrow(
    "duplicate action",
  );
  expect(() =>
    registry.register(
      defineAction({
        id: "custom.x",
        options: z.object({}),
        requires: [{ id: "missing" }],
        run: async () => outcome("success"),
      }),
    ),
  ).toThrow("unavailable capability");
});
