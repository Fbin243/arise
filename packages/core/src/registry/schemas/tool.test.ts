import { expect, test } from "bun:test";
import { ToolSchema } from "./tool.js";

test("tools require a command", () => {
  expect(ToolSchema.parse({ command: "echo", args: ["{{text}}"] }).command).toBe("echo");
  expect(ToolSchema.safeParse({}).success).toBe(false);
});
