import { expect, spyOn, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { AriseApi } from "./api.js";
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

test("renders submit help from the required input option without running the command", () => {
  const path = fileURLToPath(new URL("./main.ts", import.meta.url));
  const ordinary = Bun.spawnSync([process.execPath, path, "quest", "submit", "-h"]);
  const json = Bun.spawnSync([process.execPath, path, "quest", "submit", "--help", "--json"]);
  const help = ordinary.stdout.toString().slice(0, -1);
  expect([ordinary.exitCode, json.exitCode]).toEqual([0, 0]);
  expect([ordinary.stderr.toString(), json.stderr.toString()]).toEqual(["", ""]);
  expect(help).toContain("arise quest submit [OPTIONS] --input=<input>");
  expect(help).not.toContain("<PROMPT>");
  expect(help).toContain("EXAMPLES");
  expect(help).toContain("arise quest submit --input - --json");
  expect(help).toContain("arise quest submit --input request.json --json");
  expect(json.stdout.toString()).toBe(`${JSON.stringify({ data: { help } })}\n`);
});

test.each([
  [[], "USAGE arise "],
  [["registry", "get"], "USAGE registry get [OPTIONS] <KIND> <ID>"],
  [["quest", "timeline"], "USAGE arise quest timeline [OPTIONS] <ID>"],
  [["quest", "submit"], "USAGE arise quest submit [OPTIONS] --input=<input>"],
] as const)("dispatches and renders help in-process for %j", async (command, usage) => {
  const processForHelp: { exit(code?: number): void } = process;
  const exit = spyOn(processForHelp, "exit").mockImplementation(() => undefined);
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    await runCli([...command, "-h"]);
    const help = log.mock.calls.flat().join("\n");
    expect(stripVTControlCharacters(help)).toContain(usage);
    expect(log.mock.calls).toEqual([[help]]);

    log.mockClear();
    await runCli(["--json", ...command, "--help"]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ data: { help } })]]);
    expect(exit.mock.calls).toEqual([[0], [0]]);
    expect(error).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
    log.mockRestore();
    exit.mockRestore();
  }
});

test("submits escaped submit as request text after pipeline flags", async () => {
  const exitCode = process.exitCode;
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const acceptance = { id: "fixture-quest", pipeline: "lab-ok", route: { by: "explicit", rule: "lab-ok" } } as const;
  const start = spyOn(AriseApi.prototype, "start").mockResolvedValue(acceptance);
  try {
    await runCli(["--json", "quest", "--repo", "fixture-repo", "--pipeline", "lab-ok", "--", "submit"]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith("fixture-repo", "submit", { pipeline: "lab-ok" });
    expect(log.mock.calls).toEqual([[JSON.stringify({ data: acceptance })]]);
  } finally {
    process.exitCode = exitCode ?? 0;
    start.mockRestore();
    log.mockRestore();
  }
});

test("forwards a standalone planning flag and still validates structured execution mode", async () => {
  const exitCode = process.exitCode;
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  const start = spyOn(AriseApi.prototype, "start").mockResolvedValue({
    id: "fixture-quest",
    pipeline: "demo",
    route: { by: "static", rule: "demo" },
  });
  try {
    await runCli(["quest", "hello", "--repo", "fixture-repo", "--grill"]);
    expect(start).toHaveBeenCalledWith("fixture-repo", "hello", { facts: { "plan.mode": "grill" } });
    expect(log).toHaveBeenCalledWith("quest fixture-quest accepted");

    await runCli(["quest", "hello", "--repo", "fixture-repo", "--direct", "--mode", "invalid"]);
    expect(error).toHaveBeenCalledWith("Invalid mode");
    expect(process.exitCode).toBe(1);
    expect(start).toHaveBeenCalledTimes(1);
  } finally {
    process.exitCode = exitCode ?? 0;
    start.mockRestore();
    error.mockRestore();
    log.mockRestore();
  }
});

test("dispatches stop only when a quest ID or --all is supplied", async () => {
  const exitCode = process.exitCode;
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  const questIdentity = spyOn(AriseApi.prototype, "questIdentity").mockResolvedValue({ id: "fixture-quest" });
  const stopQuest = spyOn(AriseApi.prototype, "stopQuest").mockResolvedValue({ ok: true });
  const stopAll = spyOn(AriseApi.prototype, "stopAll").mockResolvedValue({ ok: true });
  try {
    await runCli(["stop"]);
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("arise stop --all"));
    expect(questIdentity).not.toHaveBeenCalled();
    expect(stopQuest).not.toHaveBeenCalled();
    expect(stopAll).not.toHaveBeenCalled();

    await runCli(["stop", "fixture", "--reason", "fixture reason"]);
    expect(questIdentity).toHaveBeenCalledWith("fixture");
    expect(stopQuest).toHaveBeenCalledWith("fixture-quest", "fixture reason");
    expect(stopAll).not.toHaveBeenCalled();

    await runCli(["stop", "--all"]);
    expect(stopAll).toHaveBeenCalledTimes(1);
    expect(stopQuest).toHaveBeenCalledTimes(1);
  } finally {
    process.exitCode = exitCode ?? 0;
    stopAll.mockRestore();
    stopQuest.mockRestore();
    questIdentity.mockRestore();
    error.mockRestore();
    log.mockRestore();
  }
  expect(process.exitCode).toBe(exitCode ?? 0);
});
