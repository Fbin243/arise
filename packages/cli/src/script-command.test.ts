import { describe, expect, it } from "bun:test";
import { runCommand } from "citty";
import { AriseApi, type ScriptTestResult } from "./api.js";
import { describeStepResult, flagValues, parseEnvFlags, scriptCommand } from "./script-command.js";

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

type JsonValue = Extract<ScriptTestResult["result"], { kind: "json" }>["value"];

describe("script test protocol 2", () => {
  const clientOf = (bodies: unknown[], result: unknown) =>
    new AriseApi({
      baseUrl: "http://x",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true, result });
      }) as never,
    });

  it("sends the protocol and rejects values other than 1 or 2", async () => {
    const bodies: unknown[] = [];
    const client = clientOf(bodies, { kind: "silent" });
    await runCommand(scriptCommand(client), { rawArgs: ["test", "a.py", "--protocol", "2"] });
    await runCommand(scriptCommand(client), { rawArgs: ["test", "a.py", "--protocol", "1"] });
    expect(bodies).toEqual([
      { run: "a.py", kind: "step", protocol: 2, input: {}, args: [], env: {} },
      { run: "a.py", kind: "step", protocol: 1, input: {}, args: [], env: {} },
    ]);
    await expect(runCommand(scriptCommand(client), { rawArgs: ["test", "a.py", "--protocol", "3"] })).rejects.toThrow(
      "--protocol must be 1 or 2",
    );
  });

  it("describes a parsed step result without applying it", () => {
    const json = (value: JsonValue) => ({ ok: true, result: { kind: "json" as const, value } });
    expect(describeStepResult({ ok: true, result: { kind: "silent" } })).toEqual([]);
    expect(describeStepResult(json({}))).toEqual(["outcome: success"]);
    expect(
      describeStepResult(
        json({
          outcome: "halt",
          detail: "stop",
          outputs: { a: 1 },
          facts: { f: 1, g: null },
          events: [{ name: "e" }],
          notify: "n",
          repo: "/r",
        }),
      ),
    ).toEqual([
      "outcome: halt",
      "detail: stop",
      "outputs: a",
      "facts: f, -g (needs requires: facts)",
      "events: 1 (needs requires: events)",
      "notify: yes (needs requires: channels)",
      "repo: /r (needs requires: kernel)",
    ]);
    expect(describeStepResult(json({ outcome: "nope" }))[0]).toContain("unknown");
  });
});
