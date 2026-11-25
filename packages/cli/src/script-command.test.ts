import { describe, expect, it } from "bun:test";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { flagValues, parseEnvFlags, scriptCommand } from "./script-command.js";

describe("script test flags", () => {
  it("collects one, many or no --arg values in order", () => {
    expect(flagValues(undefined)).toEqual([]);
    expect(flagValues("a")).toEqual(["a"]);
    expect(flagValues(["a", "b", "a"])).toEqual(["a", "b", "a"]);
  });

  it("parses repeated --env KEY=VALUE and keeps '=' inside values", () => {
    expect(parseEnvFlags([])).toEqual({});
    expect(parseEnvFlags(["A=1", "URL=https://x.test/?q=1", "EMPTY="])).toEqual({ A: "1", URL: "https://x.test/?q=1", EMPTY: "" });
  });

  it("rejects an --env without a key or an equals sign", () => {
    expect(() => parseEnvFlags(["NOPE"])).toThrow('--env expects KEY=VALUE, got "NOPE"');
    expect(() => parseEnvFlags(["=x"])).toThrow("--env expects KEY=VALUE");
  });
});

describe("script test kinds", () => {
  it("sends the route kind and rejects unknown kinds", async () => {
    const bodies: unknown[] = [];
    const client = new AriseApi({
      baseUrl: "http://x",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true, result: { kind: "silent" } });
      }) as never,
    });
    await runCommand(scriptCommand(client), { rawArgs: ["test", "pick.py", "--kind", "route"] });
    expect(bodies).toEqual([{ run: "pick.py", kind: "route", input: {}, args: [], env: {} }]);
    await expect(runCommand(scriptCommand(client), { rawArgs: ["test", "pick.py", "--kind", "nope"] })).rejects.toThrow(
      "--kind must be one of",
    );
  });
});
