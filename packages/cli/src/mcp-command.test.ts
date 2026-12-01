import { afterEach, expect, test } from "bun:test";
import { runCommand } from "citty";
import { mcpCommand, registerMcpRuntime } from "./mcp-command.js";

afterEach(() => registerMcpRuntime());

test("compiled stdio invokes only the explicitly registered runtime", async () => {
  let calls = 0;
  registerMcpRuntime(async () => {
    calls += 1;
  });
  await runCommand(mcpCommand(), { rawArgs: ["serve"] });
  expect(calls).toBe(1);
});

test("compiled runtime failures propagate rather than printing a successful result", async () => {
  registerMcpRuntime(async () => {
    throw new Error("fixture runtime unavailable");
  });
  await expect(runCommand(mcpCommand(), { rawArgs: ["serve"] })).rejects.toThrow("fixture runtime unavailable");
});
