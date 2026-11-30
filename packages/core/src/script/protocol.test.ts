import { describe, expect, it } from "bun:test";
import type { ScriptRunArgs, ScriptRunResult } from "@arise/sdk";
import { eventsOf, expandKeys, expandSecret, parseOutput, resolveRun, runScript, scriptDirs } from "./protocol.js";

const ok = (stdout: string, over: Partial<ScriptRunResult> = {}): ScriptRunResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  timedOut: false,
  truncated: false,
  ...over,
});

describe("script output", () => {
  it("parses a JSON object, plain text and silence", () => {
    expect(parseOutput(ok('{"outcome":"wait"}\n'), 10)).toEqual({ kind: "json", value: { outcome: "wait" } });
    expect(parseOutput(ok("hello there\n"), 10)).toEqual({ kind: "text", text: "hello there" });
    expect(parseOutput(ok(""), 10)).toEqual({ kind: "silent" });
    expect(parseOutput(ok("  [SILENT]\n"), 10)).toEqual({ kind: "silent" });
  });

  it("treats arrays and broken JSON as text", () => {
    expect(parseOutput(ok("[1,2]"), 10).kind).toBe("text");
    expect(parseOutput(ok("{not json"), 10)).toEqual({ kind: "text", text: "{not json" });
  });

  it("fails on a non-zero exit with the stderr tail and on a timeout", () => {
    expect(parseOutput(ok("out", { exitCode: 3, stderr: "boom\n" }), 10)).toEqual({ kind: "failed", detail: "exit 3: boom" });
    expect(parseOutput(ok("only stdout", { exitCode: 1 }), 10)).toEqual({ kind: "failed", detail: "exit 1: only stdout" });
    expect(parseOutput(ok("", { exitCode: null, timedOut: true }), 7)).toEqual({
      kind: "failed",
      detail: "timed out after 7s",
      timedOut: true,
    });
    expect(parseOutput(ok("", { exitCode: 75, stderr: "busy" }), 10)).toEqual({ kind: "failed", detail: "exit 75: busy", transient: true });
    const long = parseOutput(ok("", { exitCode: 1, stderr: "x".repeat(5000) }), 10);
    expect(long.kind === "failed" && long.detail.length < 2100).toBe(true);
  });
});

describe("script resolution and keys", () => {
  it("resolves relative paths against the layer scripts dir, then home, then PATH", () => {
    const dirs = scriptDirs("/proj/.arise/pipelines/p.yaml", "/home/u/.arise");
    expect(dirs).toEqual(["/proj/.arise/scripts", "/home/u/.arise/scripts"]);
    const exists = (p: string) => p === "/home/u/.arise/scripts/a.sh";
    expect(resolveRun("a.sh", dirs, exists)).toBe("/home/u/.arise/scripts/a.sh");
    expect(resolveRun("/abs/b.sh", dirs, exists)).toBe("/abs/b.sh");
    expect(resolveRun("kubectl", dirs, exists)).toBe("kubectl");
    expect(resolveRun("sub/c.sh", dirs, () => false)).toBe("/proj/.arise/scripts/sub/c.sh");
    expect(resolveRun("scripts/a.sh", dirs, exists)).toBe("/home/u/.arise/scripts/a.sh");
    expect(resolveRun("scripts/missing.sh", dirs, () => false)).toBe("/proj/.arise/scripts/missing.sh");
    expect(resolveRun("tools/a.sh", dirs, (path) => path === "/proj/.arise/tools/a.sh")).toBe("/proj/.arise/tools/a.sh");
  });

  it(`expands \${KEY} from the keys store and rejects missing ones`, () => {
    const lookup = (n: string) => ({ TOKEN: "abc" })[n];
    expect(expandKeys({ A: `Bearer \${TOKEN}`, B: "plain $HOME" }, lookup)).toEqual({ A: "Bearer abc", B: "plain $HOME" });
    expect(() => expandKeys({ A: `\${NOPE}` }, lookup)).toThrow("key NOPE is not set");
    expect(expandSecret(`\${TOKEN}`, lookup)).toBe("abc");
    expect(expandSecret("TOKEN", lookup)).toBe("abc");
    expect(expandSecret(undefined, lookup)).toBeUndefined();
  });

  it("reads declared events", () => {
    expect(eventsOf([{ name: "custom.a", payload: { x: 1 }, key: "k" }, { name: "" }, 4, { name: "custom.b" }])).toEqual([
      { name: "custom.a", payload: { x: 1 }, key: "k" },
      { name: "custom.b", payload: {} },
    ]);
  });
});

describe("runScript", () => {
  it("writes the protocol envelope to stdin and sets the protocol env", async () => {
    const calls: ScriptRunArgs[] = [];
    const port = {
      async run(a: ScriptRunArgs) {
        calls.push(a);
        return ok("done");
      },
    };
    const out = await runScript(
      port,
      { run: "x.sh", args: ["a"], env: { TOKEN: `\${T}` }, timeoutSec: 5 },
      { kind: "cron", dirs: ["/d"], cwd: "/w", home: "/h", key: (n) => (n === "T" ? "secret" : undefined) },
      { job: { id: "j" }, state: { n: 1 } },
    );
    expect(out).toEqual({ kind: "text", text: "done" });
    const call = calls[0];
    expect(call).toMatchObject({ path: "x.sh", args: ["a"], cwd: "/w", timeoutSec: 5 });
    expect(call?.env).toMatchObject({
      TOKEN: "secret",
      ARISE_PROTOCOL: "1",
      ARISE_KIND: "cron",
      ARISE_HOME: "/h",
      ARISE_FEATURES: "retry",
    });
    expect(JSON.parse(call?.input ?? "")).toEqual({ protocol: 1, kind: "cron", job: { id: "j" }, state: { n: 1 } });
  });

  it("sends protocol 2 in the envelope and environment when the scope asks for it", async () => {
    const calls: ScriptRunArgs[] = [];
    const port = {
      async run(a: ScriptRunArgs) {
        calls.push(a);
        return ok("done");
      },
    };
    const scope = { kind: "step" as const, protocol: 2 as const, dirs: [], cwd: "/w", home: null, key: () => undefined };
    await runScript(port, { run: "x.sh", args: [], env: {}, timeoutSec: 5 }, scope, { params: { a: 1 } });
    expect(calls[0]?.env).toMatchObject({ ARISE_PROTOCOL: "2", ARISE_KIND: "step" });
    expect(JSON.parse(calls[0]?.input ?? "")).toEqual({ protocol: 2, kind: "step", params: { a: 1 } });
  });

  it("fails without running when a referenced key is missing or the runner throws", async () => {
    let ran = false;
    const port = {
      async run(): Promise<ScriptRunResult> {
        ran = true;
        throw new Error("ENOENT");
      },
    };
    const scope = { kind: "step" as const, dirs: [], cwd: "/", home: null, key: () => undefined };
    const missing = await runScript(port, { run: "x", args: [], env: { A: `\${K}` }, timeoutSec: 1 }, scope, {});
    expect(missing.kind === "failed" && missing.detail).toContain("key K is not set");
    expect(ran).toBe(false);
    const thrown = await runScript(port, { run: "x", args: [], env: {}, timeoutSec: 1 }, scope, {});
    expect(thrown.kind === "failed" && thrown.detail).toContain("could not start x: ENOENT");
  });
});
