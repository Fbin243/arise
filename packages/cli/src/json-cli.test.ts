import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(join(tmpdir(), "arise-json-cli-"));
const cli = fileURLToPath(new URL("./main.ts", import.meta.url));
const calls: { method: string; path: string; body: unknown }[] = [];
let policy: unknown = { allow: [] };
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    calls.push({ method: request.method, path, body: request.method === "GET" ? undefined : await request.json() });
    if (path === "/api/events" || path === "/api/logs/stream") {
      return new Response('event: log\ndata: {"text":"fixture","url":"http://localhost/auth?token=private-stream-value"}\n\n', {
        headers: { "content-type": "text/event-stream" },
      });
    }
    if (path === "/api/quests")
      return Response.json([
        { id: "full-untruncated-quest-id", status: "waiting", lane: "waiting", costUsd: 0, title: "fixture", facts: {} },
      ]);
    if (path === "/api/quests/missing") return Response.json({ error: "not found", problems: ["missing quest"] }, { status: 404 });
    if (path === "/api/status") return Response.json({ stopped: true });
    if (path === "/api/registry/entries/cron") return Response.json({ items: [{ id: "nightly" }] });
    if (path === "/api/packs/a/b/settings") return Response.json({ path: "/fixture/config.yaml", reloadProblems: ["warning"] });
    if (path === "/api/providers") return Response.json([]);
    if (path === "/api/config/approval-policy") {
      expect(request.headers.get("authorization")).toBe("Bearer fixture-local-token");
      return Response.json(policy);
    }
    return Response.json({ ok: true, id: "full-untruncated-quest-id", items: [] });
  },
});

afterAll(() => {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

async function run(args: string[], stdin?: string) {
  const process = Bun.spawn([Bun.which("bun") ?? Bun.argv[0] ?? "bun", cli, ...args], {
    env: {
      HOME: home,
      ARISE_HOME: home,
      ARISE_API_URL: server.url.origin,
      ARISE_API_TOKEN: "fixture-local-token",
      ARISE_TUNNEL: "none",
      PATH: "",
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("spawned existing and named read commands produce one native JSON result", async () => {
  const status = await run(["status", "--json"]);
  expect(status.exitCode).toBe(0);
  expect(status.stdout.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(status.stdout).data[0].id).toBe("full-untruncated-quest-id");
  const state = await run(["system", "status", "--json"]);
  expect(JSON.parse(state.stdout)).toEqual({ data: { stopped: true } });
  const registry = await run(["registry", "list", "cron", "--json"]);
  expect(JSON.parse(registry.stdout).data.items[0].id).toBe("nightly");
});

test("connection initialization errors produce one redacted JSON error before transport", async () => {
  const child = Bun.spawn([process.execPath, cli, "system", "status", "--json"], {
    env: { HOME: home, ARISE_HOME: home, ARISE_API_URL: "http://fixture-password@localhost", PATH: "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(exitCode).toBe(1);
  expect(stdout.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(stdout)).toMatchObject({ error: { code: "CLI_ERROR" } });
  expect(stdout + stderr).not.toContain("fixture-password");
});

test("literal quest prompts can escape names reserved by the new read subcommands", async () => {
  const result = await run(["--json", "quest", "--", "steps"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED", operation: "request_submit" } });
});

test("new subcommands preserve their own read output and approval policy without running the parent", async () => {
  const before = calls.length;
  const prices = await run(["model", "prices", "--json"]);
  expect(prices.exitCode).toBe(0);
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/model-prices"]);
  const next = calls.length;
  const doctor = await run(["doctor", "get", "--cached", "--json"]);
  expect(doctor.exitCode).toBe(0);
  expect(JSON.parse(doctor.stdout)).toHaveProperty("data");
  expect(calls.slice(next).map((call) => [call.method, call.path])).toEqual([["GET", "/api/health/doctor"]]);
});

test("manual agent connection exports the selected home and daemon origin without credentials", async () => {
  const result = await run(["agent", "connect", "--agent", "fixture-client", "--scope", "user", "--json"]);
  expect(result.exitCode).toBe(0);
  const data: unknown = JSON.parse(result.stdout);
  expect(JSON.stringify(data)).toContain(server.url.origin);
  expect(JSON.stringify(data)).toContain(home);
  expect(result.stdout + result.stderr).not.toContain("fixture-local-token");
});

test("spawned observations emit only bounded redacted NDJSON and no trailing result envelope", async () => {
  for (const args of [
    ["events", "--follow", "--timeout", "1", "--max-events", "1", "--json"],
    ["logs", "stream", "--follow", "--timeout", "1", "--max-events", "1", "--level", "fatal", "--json"],
    ["logs", "--follow", "--timeout", "1", "--max-events", "1", "--level", "fatal", "--json"],
  ]) {
    const result = await run(args);
    expect(result.exitCode).toBe(0);
    const frames: unknown[] = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: "event", event: "log" });
    expect(frames[1]).toMatchObject({ type: "summary", count: 1, truncated: true, timedOut: false });
    expect(result.stdout + result.stderr).not.toContain("private-stream-value");
    expect(result.stdout).not.toContain('"data":null');
    expect(result.stderr).toBe("");
  }
});

test("stream validation failures use stderr even before the first frame", async () => {
  const before = calls.length;
  const result = await run(["events", "--follow", "--timeout", "0", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(result.stdout).toBe("");
  expect(JSON.parse(result.stderr)).toHaveProperty("error");
  expect(calls).toHaveLength(before);
});

test("API errors remain nonzero and full exact IDs never require list prefix resolution", async () => {
  const before = calls.length;
  const result = await run(["show", "missing", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).error.httpStatus).toBe(404);
  expect(calls.slice(before).map((call) => call.path)).toEqual(["/api/quests/missing"]);
});

test("pack config new and legacy inputs retain parsing but require trusted approval before mutation", async () => {
  const before = calls.length;
  const result = await run(["pack", "config", "a/b", "--json", '{"setting":1}', "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).error.code).toBe("CONFIRMATION_REQUIRED");
  expect(result.stderr).toContain("deprecated");
  const modern = await run(["pack", "config", "a/b", "--config-file", "-", "--json"], '{"enabled":"yes"}');
  expect(modern.exitCode).toBe(1);
  expect(JSON.parse(modern.stdout).error.code).toBe("CONFIRMATION_REQUIRED");
  expect(calls).toHaveLength(before);
});

test("JSON rejects risky operations and literal credentials before mutation or prompt", async () => {
  const before = calls.length;
  const result = await run(["resume", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).error.code).toBe("CONFIRMATION_REQUIRED");
  const key = await run(["login", "provider", "--key", "private-fixture-secret", "--json"]);
  expect(key.exitCode).toBe(1);
  expect(key.stdout + key.stderr).not.toContain("private-fixture-secret");
  expect(JSON.parse(key.stdout).error.code).toBe("PRIVATE_INPUT_REQUIRED");
  const daemon = await run(["daemon", "--json"]);
  expect(daemon.exitCode).toBe(1);
  expect(JSON.parse(daemon.stdout).error.code).toBe("UNSUPPORTED_OUTPUT");
  expect(calls.slice(before).map((call) => [call.method, call.path])).toEqual([["GET", "/api/config/approval-policy"]]);
});

test("full request submission validates stdin and fails closed without trusted consent", async () => {
  const before = calls.length;
  const result = await run(["quest", "submit", "--input", "-", "--json"], '{"text":"hello","facts":{"x":1},"key":"stable"}');
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).error.code).toBe("CONFIRMATION_REQUIRED");
  expect(calls.slice(before).map((call) => [call.method, call.path])).toEqual([["GET", "/api/config/approval-policy"]]);
  const invalid = await run(["quest", "submit", "--input", "-", "--json"], '{"text":"hello","unknown":true}');
  expect(JSON.parse(invalid.stdout).error.code).toBe("INVALID_INPUT");
  expect(calls).toHaveLength(before + 1);
});

test("spawned JSON requests honor exact policy grants and stop before mutation after revocation or invalid policy", async () => {
  const args = ["quest", "submit", "--input", "-", "--json"];
  const body = { text: "preserve request", facts: { nested: [1, true] }, key: "stable" };
  try {
    policy = { allow: ["request_submit"] };
    const before = calls.length;
    const allowed = await run(args, JSON.stringify(body));
    expect(allowed.exitCode).toBe(0);
    expect(calls.slice(before)).toEqual([
      { method: "GET", path: "/api/config/approval-policy", body: undefined },
      { method: "POST", path: "/api/requests", body: { ...body, source: "cli" } },
    ]);
    for (const denied of [{ allow: [] }, { allow: ["request_*"] }, { allow: ["provider_connect"] }]) {
      policy = denied;
      const next = calls.length;
      const result = await run(args, JSON.stringify(body));
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.stdout).error.code).toBe("CONFIRMATION_REQUIRED");
      expect(calls.slice(next)).toEqual([{ method: "GET", path: "/api/config/approval-policy", body: undefined }]);
    }
  } finally {
    policy = { allow: [] };
  }
});
