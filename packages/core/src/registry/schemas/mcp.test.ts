import { expect, test } from "bun:test";
import { McpSchema } from "./mcp.js";

test("mcp files are strict", () => {
  expect(McpSchema.parse({ command: "npx", args: ["-y", "x"] }).enabled).toBe(true);
  expect(McpSchema.safeParse({ command: "npx", extra: true }).success).toBe(false);
});
