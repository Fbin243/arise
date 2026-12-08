import { afterEach, expect, test } from "bun:test";
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { reconcileProcesses, type ReconcileReport } from "@arise/sdk/process-reconcile";
import { setup } from "../app/test-support.js";
import { ProcessJanitor } from "../infra/process-janitor.js";

const fixtures: ReturnType<typeof setup>[] = [];

afterEach(() => {
  for (const value of fixtures.splice(0)) {
    value.engine.close();
    rmSync(value.dir, { recursive: true, force: true });
  }
});

function fixture(janitor?: ProcessJanitor) {
  const value = setup({}, undefined, {}, janitor === undefined ? {} : { janitor });
  fixtures.push(value);
  return value;
}

test("janitor routes require authentication, never cache reports and report unavailable services", async () => {
  let calls = 0;
  const janitor = new ProcessJanitor(
    "/unused",
    () => undefined,
    async (_, options) => {
      calls++;
      return { ...options, actions: [] };
    },
  );
  const { rawApp, app } = fixture(janitor);
  for (const [path, method] of [
    ["", "GET"],
    ["/dry-run", "POST"],
    ["/run", "POST"],
    ["/events", "GET"],
  ] as const) {
    expect((await rawApp.request(`/api/janitor${path}`, { method })).status).toBe(401);
  }
  expect(calls).toBe(0);
  const response = await app.request("/api/janitor");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ scope: "processes", running: false });
  expect((await fixture().app.request("/api/janitor/run", { method: "POST" })).status).toBe(503);
  expect((await fixture().app.request("/api/janitor")).status).toBe(503);
  expect((await fixture().app.request("/api/janitor/dry-run", { method: "POST" })).status).toBe(503);
});

test("HTTP dry runs preserve ledger bytes, metadata and latest report; apply removes only proven dead groups", async () => {
  const base = fixture();
  const ledger = openProcessLedger(join(base.dir, "ledger"), true);
  const owner = { pid: 101, startId: "owner", groupId: 101 };
  const dead = ledger.register(owner, { pid: 202, startId: "child", groupId: 202 });
  const live = ledger.register({ pid: 404, startId: "live-owner", groupId: 404 }, { pid: 303, startId: "live", groupId: 303 });
  const janitor = new ProcessJanitor(
    ledger.root,
    () => undefined,
    (root, options) =>
      reconcileProcesses(root, {
        ...options,
        now: Math.max(dead.createdAt, live.createdAt) + 60_000,
        probe: (pid) => {
          if (pid === 404) return { status: "alive", identity: live.owner };
          if (pid === 303) return { status: "alive", identity: live.process };
          return { status: "dead" };
        },
        groupProbe: () => "empty",
        signal: () => {
          throw new Error("unexpected signal");
        },
      }),
  );
  const { app } = fixture(janitor);
  const snapshot = () =>
    readdirSync(ledger.root).map((name) => {
      const path = join(ledger.root, name);
      return { name, data: readFileSync(path, "utf8"), mtime: statSync(path).mtimeMs };
    });
  const before = snapshot();
  const preview = await app.request("/api/janitor/dry-run", { method: "POST" });
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({ dryRun: true, scope: "processes", counts: { removed: 1, "live-owner": 1 } });
  expect(snapshot()).toEqual(before);
  expect(janitor.status().last).toBeUndefined();
  const result = await app.request("/api/janitor/run", { method: "POST" });
  expect(result.status).toBe(200);
  expect(ledger.read()).toEqual([live]);
  const response = await app.request("/api/status");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const status = await response.json();
  expect(status).toMatchObject({ janitor: { running: false, last: { dryRun: false, totalActions: 2 } } });
  const previous = janitor.status();
  await app.request("/api/janitor/dry-run", { method: "POST" });
  expect(janitor.status()).toEqual(previous);
});

test("HTTP sweeps are single-flight and fail closed on corrupt ledgers", async () => {
  const pending = Promise.withResolvers<ReconcileReport>();
  const janitor = new ProcessJanitor(
    "/unused",
    () => undefined,
    () => pending.promise,
  );
  const { app } = fixture(janitor);
  const first = app.request("/api/janitor/run", { method: "POST" });
  await Bun.sleep(0);
  expect((await app.request("/api/janitor/run", { method: "POST" })).status).toBe(409);
  expect((await app.request("/api/janitor/dry-run", { method: "POST" })).status).toBe(409);
  pending.resolve({ dryRun: false, actions: [] });
  expect((await first).status).toBe(200);
  const dir = fixture().dir;
  const ledger = openProcessLedger(join(dir, "ledger"), true);
  writeFileSync(join(ledger.root, "unknown"), "preserve", { mode: 0o600 });
  const broken = fixture(new ProcessJanitor(ledger.root, () => undefined));
  for (const path of ["dry-run", "run"]) {
    const response = await broken.app.request(`/api/janitor/${path}`, { method: "POST" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: expect.any(String), totalActions: 0 });
  }
  expect(readFileSync(join(ledger.root, "unknown"), "utf8")).toBe("preserve");
});
