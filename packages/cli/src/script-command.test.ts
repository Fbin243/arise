import { afterAll, describe, expect, it, spyOn } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";
import { AriseApi, type ScriptTestResult } from "./api.js";
import { describeStepResult, flagValues, parseEnvFlags, scriptCommand } from "./script-command.js";
import { outputClient, runOutput } from "./output.js";

const home = mkdtempSync(join(tmpdir(), "arise-script-options-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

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
      baseUrl: "http://localhost",
      fetchImpl: (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(Response.json({ ok: true, result: { kind: "silent" } }));
      },
    });
    await runCommand(scriptCommand(client), { rawArgs: ["test", "pick.py", "--kind", "route"] });
    expect(bodies).toEqual([{ run: "pick.py", kind: "route", input: {}, args: [], env: {} }]);
    await expect(runCommand(scriptCommand(client), { rawArgs: ["test", "pick.py", "--kind", "nope"] })).rejects.toThrow(
      "--kind must be one of",
    );
  });
});

type JsonValue = Extract<ScriptTestResult["result"], { kind: "json" }>["value"];

describe("script test", () => {
  const clientOf = (bodies: unknown[], result: unknown) =>
    new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(Response.json({ ok: true, result }));
      },
    });

  it("sends no protocol field", async () => {
    const bodies: unknown[] = [];
    await runCommand(scriptCommand(clientOf(bodies, { kind: "silent" })), { rawArgs: ["test", "a.py"] });
    expect(bodies).toEqual([{ run: "a.py", kind: "step", input: {}, args: [], env: {} }]);
  });

  it("preserves every script body field including timeout and native JSON output", async () => {
    const bodies: unknown[] = [];
    const input = join(home, "input.json");
    writeFileSync(input, JSON.stringify({ nested: [1, false, null] }));
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(true, () =>
        runCommand(scriptCommand(clientOf(bodies, { kind: "silent" })), {
          rawArgs: [
            "test",
            "fixture.py",
            "--kind",
            "watch",
            "--input",
            input,
            "--arg=a",
            "--arg=-b",
            "--env",
            "A=x=y",
            "--env",
            "EMPTY=",
            "--repo",
            "/repo",
            "--timeout",
            "2.5",
          ],
        }),
      );
      expect(bodies).toEqual([
        {
          run: "fixture.py",
          kind: "watch",
          input: { nested: [1, false, null] },
          args: ["a", "-b"],
          env: { A: "x=y", EMPTY: "" },
          repo: "/repo",
          timeoutSec: 2.5,
        },
      ]);
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: { ok: true, result: { kind: "silent" } } });
    } finally {
      log.mockRestore();
    }
  });

  it("rejects invalid timeout and non-object input before transport", async () => {
    const bodies: unknown[] = [];
    const command = scriptCommand(clientOf(bodies, { kind: "silent" }));
    for (const timeout of ["0", "-1", "Infinity", "NaN", ""]) {
      await expect(runCommand(command, { rawArgs: ["test", "fixture.py", "--timeout", timeout] })).rejects.toThrow("--timeout");
    }
    const input = join(home, "invalid.json");
    writeFileSync(input, "[]");
    await expect(runCommand(command, { rawArgs: ["test", "fixture.py", "--input", input] })).rejects.toThrow("JSON object");
    expect(bodies).toEqual([]);
  });

  it("the production output-client boundary denies JSON script execution before HTTP", async () => {
    const bodies: unknown[] = [];
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(true, () =>
        runCommand(scriptCommand(outputClient(clientOf(bodies, { kind: "silent" }))), {
          rawArgs: ["test", "fixture.py", "--timeout", "2"],
        }),
      );
      expect(process.exitCode).toBe(1);
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
      expect(bodies).toEqual([]);
    } finally {
      log.mockRestore();
      process.exitCode = 0;
    }
  });

  it.each(['{"nested":[1e400]}', JSON.stringify({ nested: ["雪".repeat(90_000)] })])(
    "rejects overflow and oversized script input before transport",
    async (raw) => {
      const bodies: unknown[] = [];
      const input = join(home, "bounded.json");
      writeFileSync(input, raw);
      await expect(
        runCommand(scriptCommand(clientOf(bodies, { kind: "silent" })), { rawArgs: ["test", "fixture.py", "--input", input] }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(bodies).toEqual([]);
    },
  );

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
