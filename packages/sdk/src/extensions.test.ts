import { expect, test } from "bun:test";
import { z } from "zod";
import { defineChannel, defineGuardrail, defineRuntime, defineWatcher } from "./extensions.js";

test("validates guardrail decisions and rejects hidden workflow fields", async () => {
  const guardrail = defineGuardrail({
    id: "privacy",
    points: ["beforeStep"],
    evaluate: async () => ({ decision: "modify", input: { prompt: "redacted" } }),
  });
  expect(await guardrail.evaluate({ point: "beforeStep", input: {} })).toEqual({ decision: "modify", input: { prompt: "redacted" } });
  const invalid = defineGuardrail({ id: "invalid", points: ["afterAgent"], evaluate: async () => ({ decision: "allow", events: [] }) });
  await expect(invalid.evaluate({ point: "afterAgent", input: {} })).rejects.toThrow();
});

test("preserves channel receive signals and runtime identity", async () => {
  const sent: string[] = [];
  const channel = defineChannel({
    id: "team",
    send: async (message: { text: string }) => {
      sent.push(message.text);
    },
    async *receive() {
      yield { kind: "decide" as const, choice: "approve" };
    },
  });
  await channel.send({ text: "ready" });
  expect(sent).toEqual(["ready"]);
  const signals: { kind: "decide"; choice: string }[] = [];
  for await (const signal of channel.receive()) signals.push(signal);
  expect(signals).toEqual([{ kind: "decide", choice: "approve" }]);
  expect(defineRuntime({ id: "test", runtime: { available: true } }).runtime.available).toBe(true);
});

test("narrows watcher options using its declared schema", async () => {
  const watcher = defineWatcher({
    id: "external.changed",
    options: z.object({ id: z.string() }),
    run: async ({ params, state }) => ({ events: [{ name: "external.changed", payload: { id: params.id } }], state }),
  });
  expect(await watcher.run({ params: { id: "one" }, state: { cursor: 1 } })).toEqual({
    events: [{ name: "external.changed", payload: { id: "one" } }],
    state: { cursor: 1 },
  });
  expect(() => watcher.run({ params: { id: 2 }, state: {} })).toThrow();
});
