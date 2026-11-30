import { expect, test } from "bun:test";
import { AgentSchema } from "./schemas/agent.js";
import { shellPatternWarnings } from "./shell-permissions.js";

test("permissions.shell defaults to an empty list and trims patterns", () => {
  expect(AgentSchema.parse({}).permissions.shell).toEqual([]);
  expect(AgentSchema.parse({ permissions: { shell: ["  bun run lint *  "] } }).permissions.shell).toEqual(["bun run lint *"]);
  expect(AgentSchema.safeParse({ permissions: { shell: ["  "] } }).success).toBe(false);
  expect(AgentSchema.safeParse({ permissions: { shell: "git" } }).success).toBe(false);
});

test("accepts plain prefixes without warnings", () => {
  expect(shellPatternWarnings("a", ["bun run lint *", "git diff *"], false)).toEqual([]);
});

test("warns for the bare wildcard, chained operators and redundant unrestricted shell", () => {
  expect(shellPatternWarnings("a", ["*"], false)[0]).toContain("every command");
  for (const pattern of ["git diff; rm x", "a && b", "a || b", "a | b", "a `b`", "a $(b)"]) {
    expect(shellPatternWarnings("a", [pattern], false)[0]).toContain("shell operators");
  }
  expect(shellPatternWarnings("a", ["git *"], true)[0]).toContain("redundant");
  expect(shellPatternWarnings("a", [], true)).toEqual([]);
});
