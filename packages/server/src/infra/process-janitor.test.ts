import { expect, test } from "bun:test";
import type { ReconcileReport } from "@arise/sdk/process-reconcile";
import { ProcessJanitor, janitorSummary } from "./process-janitor.js";
import { registerResource } from "@arise/sdk/resource-ledger";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { probeProcess } from "@arise/sdk/process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("resource-only reconciliation preserves dry runs and defers cleanup while an owned group remains", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "janitor-resources-")));
  const ledger = join(root, "resources");
  const owner = { pid: 900000, groupId: 900000, startId: "gone" };
  const target = join(root, "scratch");
  mkdirSync(target, { mode: 0o700 });
  try {
    const entry = registerResource(ledger, target, { kind: "tree", owner });
    const path = join(ledger, `${entry.id}.json`);
    writeFileSync(path, JSON.stringify({ ...entry, createdAt: Date.now() - 60_001 }));
    const janitor = new ProcessJanitor(join(root, "ownership"), () => undefined);
    const before = readFileSync(path);
    expect((await janitor.run(true)).resources?.counts).toEqual({ "would-remove": 1 });
    expect(readFileSync(path)).toEqual(before);
    const observed = probeProcess(process.pid);
    if (observed.status !== "alive") throw new Error("test identity unavailable");
    const processes = openProcessLedger(join(root, "ownership"), true);
    const processEntry = processes.register(owner, { ...observed.identity, pid: observed.identity.groupId });
    const deferred = await janitor.run();
    expect(deferred.resources?.counts).toEqual({ unknown: 1 });
    expect(existsSync(target)).toBe(true);
    processes.remove(processEntry);
    expect((await janitor.run()).resources?.counts).toEqual({ removed: 1 });
    expect(existsSync(target)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("invalid resource ledgers abort combined reconciliation before process mutations", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "janitor-invalid-")));
  try {
    const ledger = openProcessLedger(join(root, "ownership"), true);
    const entry = ledger.register({ pid: 900000, groupId: 900000, startId: "gone" }, { pid: 900001, groupId: 900001, startId: "gone" });
    mkdirSync(join(root, "resources"), { mode: 0o700 });
    writeFileSync(join(root, "resources", "unknown"), "invalid", { mode: 0o600 });
    const janitor = new ProcessJanitor(join(root, "ownership"), () => undefined);
    const report = await janitor.run();
    expect(report.error).toContain("unknown resource");
    expect(report.actions).toEqual([]);
    expect(ledger.read()).toEqual([entry]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runs immediately and every fifteen minutes with single-flight and stop support", async () => {
  const reports: ReconcileReport[] = [];
  const pending = Promise.withResolvers<ReconcileReport>();
  let tick = (): void => undefined;
  let stopped = false;
  let calls = 0;
  const janitor = new ProcessJanitor(
    "/private/ledger",
    (report) => reports.push(report),
    async (root, options) => {
      expect(root).toBe("/private/ledger");
      expect(options).toEqual({ dryRun: false });
      calls++;
      return await pending.promise;
    },
    (callback, ms) => {
      expect(ms).toBe(900_000);
      tick = callback;
      return () => {
        stopped = true;
      };
    },
  );
  janitor.start();
  expect(janitor.status().running).toBe(true);
  tick();
  expect((await janitor.run(true)).error).toContain("already running");
  expect(calls).toBe(1);
  pending.resolve({ dryRun: false, actions: [] });
  await pending.promise;
  await Bun.sleep(0);
  expect(janitor.status()).toMatchObject({ scope: "processes", running: false, last: { dryRun: false, actions: [], totalActions: 0 } });
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ dryRun: false, actions: [], scope: "processes" });
  janitor.stop();
  expect(stopped).toBe(true);
});

test("dry runs do not replace the latest applied report or emit reports", async () => {
  const reports: ReconcileReport[] = [];
  const janitor = new ProcessJanitor(
    "/private/ledger",
    (report) => reports.push(report),
    async (_, options) => ({ ...options, actions: [] }),
  );
  expect(await janitor.run(true)).toMatchObject({ dryRun: true, actions: [], totalActions: 0, truncated: false });
  expect(janitor.status()).toEqual({ scope: "processes", running: false, last: undefined });
  expect(reports).toEqual([]);
  expect(await janitor.run()).toMatchObject({ dryRun: false, actions: [], totalActions: 0 });
  expect(reports).toHaveLength(1);
});

test("releases single-flight after a failed sweep without losing the previous report", async () => {
  let fail = false;
  const janitor = new ProcessJanitor(
    "/private/ledger",
    () => undefined,
    async (_, options) => {
      if (fail) throw new Error("unavailable");
      return { ...options, actions: [] };
    },
  );
  const previous = await janitor.run();
  fail = true;
  await expect(janitor.run()).rejects.toThrow("unavailable");
  expect(janitor.status()).toEqual({ scope: "processes", running: false, last: previous });
  fail = false;
  expect(await janitor.run()).toMatchObject({ dryRun: false, actions: [], totalActions: 0 });
});

test("bounds large reports once while preserving totals and isolates status and callback mutations", async () => {
  const actions = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), pid: i + 2, result: "live-owner" as const }));
  const janitor = new ProcessJanitor(
    "/private/ledger",
    (emitted) => {
      emitted.actions.length = 0;
      emitted.counts["live-owner"] = 0;
    },
    async (_, options) => ({ ...options, actions }),
  );
  const report = await janitor.run();
  expect(report.actions).toHaveLength(100);
  expect(report).toMatchObject({ totalActions: 10_000, truncated: true, counts: { "live-owner": 10_000 } });
  expect(report.completedAt).toBeGreaterThan(0);
  report.actions.length = 0;
  const view = janitor.status();
  expect(view.last?.actions).toHaveLength(100);
  if (view.last !== undefined) {
    view.last.actions.length = 0;
    view.last.counts["live-owner"] = 0;
  }
  expect(janitor.status().last?.actions).toHaveLength(100);
  expect(janitor.status().last?.counts["live-owner"]).toBe(10_000);
  expect(actions).toHaveLength(10_000);
});

test("applied report subscriptions exclude previews and stop on unsubscribe", async () => {
  const janitor = new ProcessJanitor(
    "/unused",
    () => undefined,
    async (_, options) => ({ ...options, actions: [] }),
  );
  const received: boolean[] = [];
  const off = janitor.subscribe((report) => {
    received.push(report.dryRun);
  });
  await janitor.run(true);
  expect(received).toEqual([]);
  await janitor.run();
  expect(received).toEqual([false]);
  off();
  await janitor.run();
  expect(received).toEqual([false]);
});

test("summaries carry counts for both sections and the error only when present", async () => {
  const janitor = new ProcessJanitor(
    "/unused",
    () => undefined,
    async () => ({
      dryRun: false,
      actions: [{ id: "a", pid: 2, result: "stopped" }],
      resources: { dryRun: false, actions: [{ id: "b", pid: 3, result: "removed" }] },
    }),
  );
  const report = await janitor.run();
  expect(janitorSummary(report)).toEqual({
    dryRun: false,
    completedAt: report.completedAt,
    totalActions: 1,
    counts: { stopped: 1 },
    resources: { removed: 1 },
  });
  const { resources, ...processes } = report;
  expect(resources?.totalActions).toBe(1);
  expect(janitorSummary({ ...processes, error: "unreadable" })).toMatchObject({ error: "unreadable", resources: {} });
});
