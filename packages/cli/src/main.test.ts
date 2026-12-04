import { expect, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { main, runCli } from "./main.js";

test("exposes HTTP-only daemon upgrade as a root command", () => {
  expect(main.subCommands).toHaveProperty("upgrade");
});

test("exposes bounded agent consultation as a root ask command", () => {
  const path = fileURLToPath(new URL("./main.ts", import.meta.url));
  const result = Bun.spawnSync([process.execPath, path, "ask", "--help"], { stdout: "pipe", stderr: "pipe" });
  const help = new TextDecoder().decode(result.stdout);
  expect(result.exitCode).toBe(0);
  expect(help).toContain("Ask another agent for bounded advice through the daemon");
  expect(help).toContain("--quest");
  expect(help).toContain("--message");
  expect(help).toContain("--key");
  expect(help).toContain("--wait");
});

test("renders submit help from the required input option without running the command", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await runCli(["quest", "submit", "-h"]);
    expect(log.mock.calls.flat().join("\n")).toContain("arise quest submit [OPTIONS] --input=<input>");
    expect(log.mock.calls.flat().join("\n")).not.toContain("<PROMPT>");
    log.mockClear();
    await runCli(["quest", "submit", "--help", "--json"]);
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
