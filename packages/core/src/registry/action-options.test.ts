import { expect, test } from "bun:test";
import { AgentOptionsSchema, ScriptOptionsSchema, TextOptionsSchema, WaitOptionsSchema } from "./action-options.js";

test("parses agent, script, wait and channel option schemas", () => {
  expect(AgentOptionsSchema.parse({ agent: "planner" })).toMatchObject({ agent: "planner", prompt: "" });
  expect(ScriptOptionsSchema.parse({ run: "job.py" }).run).toBe("job.py");
  expect(ScriptOptionsSchema.safeParse({}).success).toBe(false);
  expect(WaitOptionsSchema.parse({ until: { event: "custom.x" } }).react).toEqual([]);
  expect(WaitOptionsSchema.safeParse({}).success).toBe(false);
  expect(TextOptionsSchema.parse({}).kind).toBe("info");
});
