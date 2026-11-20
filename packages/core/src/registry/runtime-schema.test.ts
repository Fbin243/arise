import { expect, test } from "bun:test";
import { RuntimeFileSchema } from "./runtime-schema.js";

test("runtime files default to acp with conversation and abort", () => {
  const parsed = RuntimeFileSchema.parse({ id: "echo", command: "echo-agent" });
  expect(parsed).toMatchObject({
    protocol: "acp",
    args: [],
    env: [],
    capabilities: { structuredOutput: false, tools: false, mcp: false, conversation: true, abort: true },
    enabled: true,
  });
  expect(RuntimeFileSchema.safeParse({ id: "x" }).success).toBe(false);
});
