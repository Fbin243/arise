import { afterAll, describe, expect, it, spyOn } from "bun:test";
import { runCommand } from "citty";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AriseApi } from "./api.js";
import { formatWatch, formatWatcherDef } from "./watch-format.js";
import { parseParamFlags, watchCommand } from "./watch-command.js";
import { outputClient, runOutput } from "./output.js";

const home = mkdtempSync(join(tmpdir(), "arise-watch-options-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("watch command", () => {
  it("parses repeated --param flags", () => {
    expect(parseParamFlags(["namespace=dev", "filter=a=b"])).toEqual({ namespace: "dev", filter: "a=b" });
    expect(() => parseParamFlags(["broken"])).toThrow("KEY=VALUE");
  });

  it("formats watches and watcher definitions", () => {
    const line = formatWatch(
      {
        short: "abcdef12",
        watcherId: "k8s-pods",
        params: { namespace: "dev" },
        origin: "agent",
        questId: null,
        sessionId: "ses_1",
        everyMs: 60_000,
        expiresAt: 1_000_000 + 30 * 60_000,
        status: "active",
        stopReason: null,
        lastError: null,
        lastRun: { status: "success" },
      },
      1_000_000,
    );
    expect(line).toContain("abcdef12");
    expect(line).toContain("namespace=dev");
    expect(line).toContain("every 1m");
    expect(line).toContain("30m left");
    expect(line).toContain("session ses_1");
    const def = formatWatcherDef({
      id: "k8s-pods",
      enabled: true,
      value: {
        description: "pod health",
        every: "1m",
        ttlMin: 120,
        params: [
          { name: "namespace", required: true },
          { name: "level", required: false, default: "ERROR" },
        ],
        background: [],
      },
    });
    expect(def).toContain("namespace* level=ERROR");
  });

  it("posts a watch with params, ttl and binding", async () => {
    let seen: { url: string; method: string; body: string } | undefined;
    const c = new AriseApi({
      baseUrl: "http://localhost",
      fetchImpl: (url, init) => {
        seen = { url: String(url), method: init?.method ?? "", body: String(init?.body) };
        return Promise.resolve(Response.json({ created: true, watch: {} }));
      },
    });
    await c.addWatch({ watcher: "k8s-pods", params: { namespace: "dev" }, ttlMin: 30, session: "ses_1", origin: "agent" });
    expect(seen?.url).toBe("http://localhost/api/watches");
    expect(JSON.parse(seen?.body ?? "{}")).toEqual({
      watcher: "k8s-pods",
      params: { namespace: "dev" },
      ttlMin: 30,
      session: "ses_1",
      origin: "agent",
    });
  });

  it("preserves structured params and every full-body field without injecting flag defaults", async () => {
    const body = {
      watcher: "pack/watcher",
      params: { nested: { values: [1, false, null] }, text: "a=b" },
      origin: "agent",
      ttlMin: 2.5,
      quest: "full/quest",
      session: "full/session",
      every: "30s",
      deliver: ["local", { target: "fixture" }],
    };
    const path = join(home, "body.json");
    writeFileSync(path, JSON.stringify(body));
    const bodies: unknown[] = [];
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(true, () => runCommand(watchCommand(fixtureClient(bodies)), { rawArgs: ["add", "--input", path] }));
      expect(bodies).toEqual([body]);
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ data: { created: true, watch: {} } });
    } finally {
      log.mockRestore();
      process.exitCode = 0;
    }
  });

  it("keeps human param flags and rejects nonfinite legacy TTL", async () => {
    const bodies: unknown[] = [];
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(true, () =>
        runCommand(watchCommand(fixtureClient(bodies)), {
          rawArgs: [
            "add",
            "fixture",
            "--param",
            "a=x=y",
            "--param",
            "empty=",
            "--ttl",
            "30",
            "--session",
            "ses_fixture",
            "--deliver",
            "local",
            "--deliver",
            "fixture",
          ],
        }),
      );
      expect(bodies).toEqual([
        {
          watcher: "fixture",
          params: { a: "x=y", empty: "" },
          ttlMin: 30,
          origin: "agent",
          session: "ses_fixture",
          deliver: ["local", "fixture"],
        },
      ]);
      await expect(runCommand(watchCommand(fixtureClient(bodies)), { rawArgs: ["add", "fixture", "--ttl", "Infinity"] })).rejects.toThrow(
        "finite",
      );
      expect(bodies).toHaveLength(1);
    } finally {
      log.mockRestore();
      process.exitCode = 0;
    }
  });

  it("rejects malformed full bodies and mixed sources before HTTP", async () => {
    const path = join(home, "invalid.json");
    const bodies: unknown[] = [];
    const command = watchCommand(fixtureClient(bodies));
    for (const body of [
      { watcher: "fixture", params: [] },
      { watcher: "fixture", ttlMin: "30" },
      { watcher: "fixture", session: false },
      { watcher: "fixture", deliver: "local" },
      { watcher: "fixture", unexpected: true },
      { params: {} },
    ]) {
      writeFileSync(path, JSON.stringify(body));
      await expect(runCommand(command, { rawArgs: ["add", "--input", path] })).rejects.toThrow();
    }
    writeFileSync(path, JSON.stringify({ watcher: "fixture" }));
    for (const flags of [
      ["other"],
      ["--param", "x=y"],
      ["--ttl", "1"],
      ["--agent"],
      ["--no-agent"],
      ["--here"],
      ["--session", "id"],
      ["--quest", "id"],
      ["--every", "1m"],
      ["--deliver", "local"],
    ]) {
      await expect(runCommand(command, { rawArgs: ["add", "--input", path, ...flags] })).rejects.toThrow("cannot be combined");
    }
    expect(bodies).toEqual([]);
  });

  it("the production output-client boundary still denies JSON watch creation before HTTP", async () => {
    const path = join(home, "guarded.json");
    writeFileSync(path, JSON.stringify({ watcher: "fixture", params: { nested: [1, null] } }));
    const bodies: unknown[] = [];
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await runOutput(true, () => runCommand(watchCommand(outputClient(fixtureClient(bodies))), { rawArgs: ["add", "--input", path] }));
      expect(process.exitCode).toBe(1);
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
      expect(bodies).toEqual([]);
    } finally {
      log.mockRestore();
      process.exitCode = 0;
    }
  });

  it("isolated trusted approval executes stdin watch input and timeout script through production guards", async () => {
    const modulePath = (name: string) => JSON.stringify(new URL(`./${name}.ts`, import.meta.url).pathname);
    const code = `
      import { runCommand } from ${JSON.stringify(import.meta.resolve("citty"))};
      import { AriseApi } from ${modulePath("api")};
      import { watchCommand } from ${modulePath("watch-command")};
      import { scriptCommand } from ${modulePath("script-command")};
      import { outputClient, registerLocalApproval, runOutput } from ${modulePath("output")};
      const calls = [];
      let approvals = 0;
      registerLocalApproval(async () => { approvals++; return true; });
      const client = outputClient(new AriseApi({
        baseUrl: "http://127.0.0.1:12345",
        fetchImpl: async (input, init) => {
          calls.push({ url: String(input), body: JSON.parse(String(init.body)) });
          if (String(input).endsWith("/scripts/test")) return Response.json({ ok: true, result: { kind: "silent" } });
          return Response.json({ created: true, watch: { short: "fixture", status: "active", watcherId: "fixture",
            params: {}, everyMs: 60000, expiresAt: null, questId: null, sessionId: null, origin: "user", lastRun: null } });
        },
      }));
      await runOutput(false, () => runCommand(watchCommand(client), { rawArgs: ["add", "--input", "-"] }));
      await runOutput(false, () => runCommand(scriptCommand(client), { rawArgs: ["test", "fixture.py", "--timeout", "2.5"] }));
      console.log(JSON.stringify({ calls, approvals }));
    `;
    const child = Bun.spawn([process.execPath, "--eval", code], {
      cwd: home,
      env: { HOME: home, XDG_CONFIG_HOME: home, ARISE_HOME: home },
      stdin: new TextEncoder().encode(JSON.stringify({ watcher: "fixture", params: { nested: [1, false, null] } })),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(stderr).toBe("");
    expect(exit).toBe(0);
    expect(JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}")).toEqual({
      approvals: 2,
      calls: [
        { url: "http://127.0.0.1:12345/api/watches", body: { watcher: "fixture", params: { nested: [1, false, null] } } },
        {
          url: "http://127.0.0.1:12345/api/scripts/test",
          body: { run: "fixture.py", kind: "step", input: {}, args: [], env: {}, timeoutSec: 2.5 },
        },
      ],
    });
  });
});

function fixtureClient(bodies: unknown[]): AriseApi {
  return new AriseApi({
    baseUrl: "http://127.0.0.1:12345",
    fetchImpl: (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Promise.resolve(Response.json({ created: true, watch: {} }));
    },
  });
}
