import { afterEach, expect, spyOn, test } from "bun:test";
import { defineCommand, runCommand } from "citty";
import { AriseApi } from "./api.js";
import * as input from "./input.js";
import { registerLocalApproval } from "./output.js";
import { settingsCommands } from "./settings-command.js";

afterEach(() => {
  registerLocalApproval();
});

function fixture() {
  const calls: { method: string; query: string; body: unknown }[] = [];
  const client = new AriseApi({
    fetchImpl: async (url, init) => {
      calls.push({
        method: init?.method ?? "GET",
        query: new URL(String(url)).search,
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      return Response.json({ native: true, reloadProblems: ["fixture-warning"] });
    },
  });
  const command = defineCommand({ subCommands: settingsCommands(client) });
  return { calls, run: (args: string[]) => runCommand(command, { rawArgs: args }) };
}

test("config reads preserve exact scope and schema responses", async () => {
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const f = fixture();
    await f.run(["get", "--scope", "project", "--repo", "/exact/repo"]);
    await f.run(["schema"]);
    expect(f.calls).toEqual([
      { method: "GET", query: "?scope=project&repo=%2Fexact%2Frepo", body: undefined },
      { method: "GET", query: "", body: undefined },
    ]);
    expect(log.mock.calls[0]).toEqual(['{"native":true,"reloadProblems":["fixture-warning"]}']);
  } finally {
    log.mockRestore();
  }
});

test("config replacement requires explicit valid scope and trusted nonsecret approval", async () => {
  const read = spyOn(input, "readInput").mockResolvedValue({ raw: "private-config-fixture" });
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const f = fixture();
    await expect(f.run(["set", "--input", "-"])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(f.run(["set", "--scope", "project", "--input", "-"])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(f.run(["set", "--scope", "user", "--repo", "/repo", "--input", "-"])).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    await expect(f.run(["set", "--scope", "user", "--input", "-"])).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    expect(f.calls).toHaveLength(0);
    registerLocalApproval(async (request) => {
      expect(request.operation).toBe("config_replace");
      expect(request.target).toMatchObject({ scope: "user" });
      expect(JSON.stringify(request)).not.toContain("private-config-fixture");
      return true;
    });
    await f.run(["set", "--scope", "user", "--input", "-"]);
    expect(f.calls[0]?.body).toEqual({ raw: "private-config-fixture" });
    expect(f.calls[0]?.query).toBe("?scope=user");
    read.mockResolvedValue({ value: { timezone: "UTC" } });
    await f.run(["set", "--scope", "user", "--input", "-"]);
    expect(f.calls[1]?.body).toEqual({ value: { timezone: "UTC" } });
    for (const invalid of [{ raw: "x", value: {} }, { raw: 2 }, { value: {}, extra: true }, {}]) {
      read.mockResolvedValue(invalid);
      await expect(f.run(["set", "--scope", "user", "--input", "-"])).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(f.calls).toHaveLength(2);
  } finally {
    read.mockRestore();
    log.mockRestore();
  }
});
