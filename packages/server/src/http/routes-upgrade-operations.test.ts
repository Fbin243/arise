import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { setup } from "../app/test-support.js";
import { ActivityHub } from "../infra/activity.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { UpgradeBootControl } from "../upgrade/boot-control.js";
import { UpgradeCoordinator } from "../upgrade/coordinator.js";
import { Journal, journalDir } from "../upgrade/journal.js";
import { UpgradeService } from "../upgrade/service.js";
import { createApp } from "./app.js";
import { ApiAuth } from "./auth.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});

function fixture() {
  const ctx = setup();
  cleanups.push(() => {
    ctx.engine.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  });
  const identity = () => ({
    productVersion: "1.0.0",
    apiVersion: 1,
    configVersion: 1,
    schemaIndex: 1,
    buildId: "build",
    assetsHash: "assets",
    bootId: "boot",
    upgradeProtocolVersion: 1,
    installation: {
      kind: "source" as const,
      applyMechanism: "manual" as const,
      canApply: false,
      reason: "source-checkout",
      destination: null,
      manual: null,
    },
  });
  const service = new UpgradeService({
    home: ctx.home,
    engine: ctx.engine,
    identity,
    enabled: true,
    drainMs: 100,
    activity: () => ({ running: 0, queued: 0, jobs: 0 }),
    source: { list: () => Promise.reject(new Error("unused")), download: () => Promise.reject(new Error("unused")) },
  });
  const coordinator = new UpgradeCoordinator({
    home: ctx.home,
    apiBase: "http://127.0.0.1:7777",
    service,
    engine: ctx.engine,
    gate: ctx.engine.maintenance,
    enabled: true,
    drainMs: 100,
    readinessMs: 100,
    windowMs: 0,
    stopWaitMs: 100,
    spawnWorker: () => {
      throw new Error("must not spawn");
    },
    handoff: () => {
      throw new Error("must not stop");
    },
    report: (error) => {
      throw error;
    },
  });
  const state = { starts: 0, holds: 0 };
  const control = new UpgradeBootControl({
    boot: { operation: "op1", nonce: "private-nonce" },
    readiness: () => ({
      phase: "maintenance",
      operation: "op1",
      proof: "proof",
      bootId: "boot",
      productVersion: "1.0.0",
      buildId: "build",
      schemaIndex: 1,
      integrity: "ok",
      problems: [],
      assetsOk: true,
    }),
    activate: () => {
      state.starts++;
      return Promise.resolve();
    },
    hold: () => {
      state.holds++;
      return Promise.resolve();
    },
    canCommit: () => true,
  });
  const auth = new ApiAuth("tok");
  const app = createApp({
    engine: ctx.engine,
    stopFile: join(ctx.dir, "STOP"),
    auth,
    allowedOrigins: ["http://localhost:7777"],
    cdc: new ChangeBroadcaster(ctx.engine.store),
    activity: new ActivityHub(),
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: () => Promise.reject(new Error("unused")),
      oauthStatus: () => Promise.reject(new Error("unused")),
      completeOauth: () => Promise.resolve(),
    },
    identity,
    upgrade: service,
    upgradeCoordinator: coordinator,
    upgradeControl: control,
  });
  const headers = { authorization: "Bearer tok", "content-type": "application/json" };
  return { ...ctx, app, headers, auth, coordinator, state, journal: new Journal(journalDir(ctx.home, "op1")) };
}

describe("upgrade operation HTTP contract", () => {
  test("apply is authenticated, strict and idempotent with a durable 202 operation identity", async () => {
    const f = fixture();
    f.journal.append("inspected", { key: "key", digest: "digest", target: "1.1.0" });
    const body = JSON.stringify({ inspectionToken: "expired", confirm: "digest", idempotencyKey: "key" });
    expect((await f.app.request("/api/upgrade/apply", { method: "POST", body })).status).toBe(401);
    const res = await f.app.request("/api/upgrade/apply", { method: "POST", headers: f.headers, body });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, operationId: "op1", reused: true });
    expect(
      (
        await f.app.request("/api/upgrade/apply", {
          method: "POST",
          headers: f.headers,
          body: JSON.stringify({ inspectionToken: "x", confirm: "digest", idempotencyKey: "key", path: "/" }),
        })
      ).status,
    ).toBe(400);
  });

  test("cookie writes need allowed Origin and hostile Host is refused", async () => {
    const f = fixture();
    const login = await f.app.request(`/auth?token=${f.auth.loginCode()}`);
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    const body = JSON.stringify({ operation: "op1", nonce: "private-nonce" });
    expect(
      (await f.app.request("/api/upgrade/commit", { method: "POST", headers: { cookie, "content-type": "application/json" }, body }))
        .status,
    ).toBe(403);
    expect(
      (
        await f.app.request("/api/upgrade/commit", {
          method: "POST",
          headers: { cookie, origin: "http://localhost:7777", "content-type": "application/json" },
          body,
        })
      ).status,
    ).toBe(200);
    expect((await f.app.request("http://evil.test/api/upgrade/readiness", { headers: f.headers })).status).toBe(403);
  });

  test("snapshots, cancellation boundary and machine errors are stable", async () => {
    const f = fixture();
    f.journal.append("inspected", { target: "1.1.0" });
    const missing = await f.app.request("/api/upgrade/operations/unknown", { headers: f.headers });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "unknown operation", code: "not-found" });
    const snap = await f.app.request("/api/upgrade/operations/op1", { headers: f.headers });
    expect(await snap.json()).toMatchObject({ id: "op1", state: "inspected", seq: 1, outcome: null });
    const cancel = await f.app.request("/api/upgrade/operations/op1/cancel", { method: "POST", headers: f.headers, body: "{}" });
    expect(await cancel.json()).toEqual({ ok: true });
    expect((await f.app.request("/api/upgrade/operations/op1/cancel", { method: "POST", headers: f.headers, body: "{}" })).status).toBe(
      409,
    );
    expect((await f.app.request("/api/upgrade/operations/op1/events?after=-1", { headers: f.headers })).status).toBe(400);
  });

  test("SSE is authenticated, replays Last-Event-ID, and closes after the durable result", async () => {
    const f = fixture();
    f.journal.append("inspected", { target: "1.1.0" });
    f.journal.append("aborted", { code: "cancelled", message: "cancelled" });
    expect((await f.app.request("/api/upgrade/operations/op1/events")).status).toBe(401);
    const res = await f.app.request("/api/upgrade/operations/op1/events", { headers: { ...f.headers, "last-event-id": "1" } });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const text = await res.text();
    expect(text).toContain("event: upgrade");
    expect(text).toContain('"type":"aborted"');
    expect(text).not.toContain('"type":"inspected"');
    const reset = await f.app.request("/api/upgrade/operations/op1/events?after=99", { headers: f.headers });
    expect(await reset.text()).toContain("event: snapshot");
    expect((await f.app.request("/api/upgrade/operations/op1/events", { headers: { ...f.headers, "last-event-id": "no" } })).status).toBe(
      400,
    );
  });

  test("worker controls require nonce and never expose it through readiness", async () => {
    const f = fixture();
    expect((await f.app.request("/api/upgrade/readiness")).status).toBe(401);
    const ready = await f.app.request("/api/upgrade/readiness", { headers: f.headers });
    expect(await ready.text()).not.toContain("private-nonce");
    for (const action of ["commit", "hold"]) {
      expect(
        (
          await f.app.request(`/api/upgrade/${action}`, {
            method: "POST",
            headers: f.headers,
            body: JSON.stringify({ operation: "op1", nonce: "wrong-nonce" }),
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await f.app.request(`/api/upgrade/${action}`, {
            method: "POST",
            headers: f.headers,
            body: JSON.stringify({ operation: "op1", nonce: "private-nonce" }),
          })
        ).status,
      ).toBe(200);
    }
    expect(f.state).toEqual({ starts: 1, holds: 1 });
    expect((await f.app.request("/api/health")).status).toBe(200);
    expect(await (await f.app.request("/api/health")).json()).toEqual({ ok: true });
  });
});
