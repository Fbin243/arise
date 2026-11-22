import { expect, test } from "bun:test";
import { RuntimeFileSchema } from "./runtime.js";

test("runtimes are acp commands with env names", () => {
  expect(RuntimeFileSchema.parse({ command: "my-agent", args: ["--acp"], env: ["MY_AGENT_KEY"] }).protocol).toBe("acp");
  expect(RuntimeFileSchema.safeParse({ command: "x", extra: true }).success).toBe(false);
});
