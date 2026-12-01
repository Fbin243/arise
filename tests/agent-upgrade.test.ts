import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../packages/mcp/src/server.js";
import { upgradeFixture } from "./fixtures/agent-upgrade.js";
import type { ServerOptions } from "../packages/mcp/src/tools.js";

async function connected(f: ReturnType<typeof upgradeFixture>, options: ServerOptions = {}) {
  const server = createServer(f.api, { target: f.origin, ...options });
  const [remote, local] = InMemoryTransport.createLinkedPair();
  await server.connect(remote);
  const client = new Client({ name: "upgrade-fixture", version: "1" });
  await client.connect(local);
  return client;
}

test("actual upgrade HTTP contract is discoverable, authenticated, approval-gated and never implies apply readiness", async () => {
  const f = upgradeFixture();
  const client = await connected(f);
  try {
    const capability = await client.callTool({ name: "arise_capabilities", arguments: {} });
    expect(capability.structuredContent).toMatchObject({ data: { upgrade: { available: true, applyReadiness: "requires-inspection" } } });
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).not.toContain("arise_upgrade_commit");
    expect(names).not.toContain("arise_upgrade_hold");
    expect(names).not.toContain("arise_upgrade_readiness");
    for (const [name, input] of [
      ["arise_upgrade_check", {}],
      ["arise_upgrade_inspect", { preview: true }],
      ["arise_upgrade_apply", { inspectionToken: "expired", confirm: "digest", idempotencyKey: "key" }],
      ["arise_upgrade_operation_cancel", { id: "op1" }],
    ] as const) {
      expect((await client.callTool({ name, arguments: input })).isError).toBe(true);
    }
    expect(f.counters).toEqual({ discovery: 0, downloads: 0, spawn: 0 });
    const denied = await fetch(`${f.origin}/api/version`, { headers: { authorization: "Bearer wrong" } });
    expect(denied.status).toBe(401);
  } finally {
    await client.close();
    await f.close();
  }
});

test("exact fixture approvals preserve native apply idempotency, operation errors, cancellation and replay-gap snapshot", async () => {
  const f = upgradeFixture();
  const body = { inspectionToken: "expired", confirm: "digest", idempotencyKey: "key" };
  f.journal("op1").append("inspected", { key: "key", digest: "digest", target: "1.1.0" });
  const client = await connected(f, {
    approve: async (request) =>
      request.target === f.origin &&
      ((request.operation === "upgrade_apply" && JSON.stringify(request.input) === JSON.stringify(body)) ||
        (request.operation === "upgrade_operation_cancel" && request.input["id"] === "op1")),
  });
  try {
    for (let index = 0; index < 2; index++) {
      const accepted = await client.callTool({ name: "arise_upgrade_apply", arguments: body });
      expect(accepted.structuredContent).toEqual({ data: { ok: true, operationId: "op1", reused: true } });
    }
    const mismatch = await client.callTool({ name: "arise_upgrade_apply", arguments: { ...body, confirm: "different" } });
    expect(mismatch.isError).toBe(true);
    const missing = await client.callTool({ name: "arise_upgrade_operation_get", arguments: { id: "absent" } });
    expect(missing.structuredContent).toMatchObject({ error: { code: "not-found", httpStatus: 404 } });
    expect((await client.callTool({ name: "arise_upgrade_operation_cancel", arguments: { id: "op1" } })).structuredContent).toEqual({
      data: { ok: true },
    });
    const refused = await client.callTool({ name: "arise_upgrade_operation_cancel", arguments: { id: "op1" } });
    expect(refused.structuredContent).toMatchObject({ error: { code: "cancel-refused", httpStatus: 409 } });
    const replay = await client.callTool({ name: "arise_upgrade_events_observe", arguments: { id: "op1", after: 1, maxEvents: 10 } });
    expect(replay.structuredContent).toMatchObject({
      data: { count: 1, timedOut: false, events: [{ event: "upgrade", data: { seq: 2, type: "aborted" } }] },
    });
    const gap = await client.callTool({ name: "arise_upgrade_events_observe", arguments: { id: "op1", after: 99 } });
    expect(gap.structuredContent).toMatchObject({
      data: { count: 1, events: [{ event: "snapshot", data: { id: "op1", seq: 2, outcome: "aborted" } }] },
    });
    expect(f.counters).toEqual({ discovery: 0, downloads: 0, spawn: 0 });
  } finally {
    await client.close();
    await f.close();
  }
});

test("spawned CLI reads actual operations and discovers releases without downloading or applying", async () => {
  const f = upgradeFixture();
  f.journal("op1").append("inspected", { target: "1.1.0" });
  f.journal("op1").append("aborted", { code: "cancelled", message: "fixture cancellation" });
  const run = async (args: string[]) => {
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, "../packages/cli/src/main.ts"), "upgrade", ...args, "--json"], {
      cwd: f.dir,
      env: {
        HOME: f.dir,
        ARISE_HOME: f.home,
        ARISE_API_URL: f.origin,
        ARISE_API_TOKEN: "upgrade-fixture-token",
        PATH: "/usr/bin:/bin",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    const frames: unknown[] = stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return { code, frames, stderr };
  };
  try {
    const read = await run(["get", "op1"]);
    expect(read).toMatchObject({ code: 0, frames: [{ data: { id: "op1", seq: 2, outcome: "aborted" } }], stderr: "" });
    const events = await run(["events", "op1", "--after", "99"]);
    expect(events.code).toBe(0);
    expect(events.stderr).toBe("");
    expect(events.frames).toMatchObject([
      { type: "event", event: "snapshot", data: { id: "op1", seq: 2, outcome: "aborted" } },
      { type: "summary", count: 1, timedOut: false, truncated: false },
    ]);
    const discovered = await run(["check", "--refresh"]);
    expect(discovered.code).toBe(0);
    expect(discovered.frames).toMatchObject([{ data: { installation: { canApply: false } } }]);
    expect(f.counters.discovery).toBeGreaterThan(0);
    expect(f.counters.downloads).toBe(0);
    expect(f.counters.spawn).toBe(0);
  } finally {
    await f.close();
  }
});

test("approved fixture discovery and preview retain actual unavailable-release blockers without downloads or apply authority", async () => {
  const f = upgradeFixture();
  const client = await connected(f, {
    approve: async (request) =>
      request.target === f.origin &&
      (request.operation === "upgrade_check" || (request.operation === "upgrade_inspect" && request.input["preview"] === true)),
  });
  try {
    const check = await client.callTool({ name: "arise_upgrade_check", arguments: { channel: "stable", refresh: true } });
    expect(check.isError).not.toBe(true);
    expect(check.structuredContent).toMatchObject({ data: { installation: { canApply: false } } });
    const inspect = await client.callTool({
      name: "arise_upgrade_inspect",
      arguments: { target: "1.1.0", channel: "stable", preview: true },
    });
    expect(inspect.isError).not.toBe(true);
    expect(inspect.structuredContent).toMatchObject({ data: { token: null, canApply: false } });
    expect(f.counters.discovery).toBeGreaterThan(0);
    expect(f.counters.downloads).toBe(0);
    expect(f.counters.spawn).toBe(0);
  } finally {
    await client.close();
    await f.close();
  }
});
