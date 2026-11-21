import { expect, test } from "bun:test";
import { AgentOptionsSchema, ScriptOptionsSchema, TextOptionsSchema, WaitOptionsSchema } from "./action-options.js";
import { parse } from "yaml";

test("parses agent, script, wait and channel option schemas", () => {
  expect(AgentOptionsSchema.parse({ agent: "planner" })).toMatchObject({ agent: "planner", prompt: "" });
  expect(ScriptOptionsSchema.parse({ run: "job.py" }).run).toBe("job.py");
  expect(ScriptOptionsSchema.safeParse({}).success).toBe(false);
  expect(
    WaitOptionsSchema.parse(parse("triggers: [{ when: custom.x, then: { uses: wait.resolve, with: { outcome: success } } }]")).watch,
  ).toBeUndefined();
  expect(WaitOptionsSchema.safeParse({ until: { event: "custom.x", if: "event.n + 1 == 2" } }).success).toBe(false);
  expect(WaitOptionsSchema.safeParse({ until: { event: "custom.x" }, react: [] }).success).toBe(false);
  expect(ScriptOptionsSchema.safeParse({ run: "#!/bin/sh\necho hi" }).success).toBe(false);
  expect(ScriptOptionsSchema.safeParse({ shell: "a\nb" }).success).toBe(false);
  expect(ScriptOptionsSchema.safeParse({ run: "job.py", env: { TOKEN: "literal" } }).success).toBe(false);
  expect(ScriptOptionsSchema.parse({ run: "job.py", env: ["TOKEN"], timeout: "30s" }).timeout).toBe("30s");
  expect(WaitOptionsSchema.safeParse({}).success).toBe(false);
  expect(TextOptionsSchema.parse({}).kind).toBe("info");
});
