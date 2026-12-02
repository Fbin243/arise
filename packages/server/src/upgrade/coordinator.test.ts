import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MaintenanceGate } from "../app/maintenance.js";
import { setup } from "../app/test-support.js";
import { type CoordinatorDeps, UpgradeCoordinator } from "./coordinator.js";
import { createIdentity } from "./identity.js";
import type { Pinned } from "./inspection.js";
import { Journal, journalDir, listOperations } from "./journal.js";
import { MANIFEST_FILE, SIGNATURE_FILE } from "./metadata.js";
import { readPlan } from "./plan.js";
import { UpgradeService } from "./service.js";
import { stagingPaths } from "./swap.js";
import { sampleManifest, signedFixture } from "./test-support.js";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

function fixture(signedOlder = false) {
  const ctx = setup();
  const root = realpathSync(ctx.dir);
  closers.push(() => {
    ctx.engine.close();
    rmSync(root, { recursive: true, force: true });
  });
  const bin = join(root, "bin");
  mkdirSync(bin);
  const dest = join(bin, "arise");
  writeFileSync(dest, "OLD", { mode: 0o755 });
  const stem = "arise-1.1.0-darwin-arm64";
  const pkg = join(root, stem);
  mkdirSync(pkg);
  writeFileSync(join(pkg, "arise"), "NEW");
  writeFileSync(join(pkg, "build-info.json"), JSON.stringify({ version: "1.1.0", buildId: "build-new", assetsHash: "fedcba9876543210" }));
  const archive = join(root, "asset.tar.gz");
  expect(Bun.spawnSync(["tar", "--format=ustar", "-czf", archive, "-C", root, stem]).exitCode).toBe(0);
  const bytes = new Uint8Array(readFileSync(archive));
  const sha = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
  const asset = { ...sampleManifest().assets[0]!, size: bytes.length, sha256: sha(bytes), binarySha256: sha("NEW"), buildId: "build-new" };
  const manifest = sampleManifest({ assets: [asset] });
  const built = createIdentity(
    "assets",
    { kind: "standalone-binary", applyMechanism: "daemon", canApply: true, reason: "ok", destination: dest, manual: null },
    "boot",
  );
  const identity = signedOlder ? { ...built, productVersion: "2.0.0" } : built;
  const signed = signedFixture(manifest);
  const release = {
    version: "1.1.0",
    tag: "v1.1.0",
    prerelease: false,
    publishedAt: null,
    notesUrl: "https://example.test",
    assets: [
      { name: asset.name, size: bytes.length, url: "https://api.github.com/fixture" },
      ...[MANIFEST_FILE, SIGNATURE_FILE].map((name) => ({ name, size: 1, url: `https://api.github.com/${name}` })),
    ],
  };
  const pinned: Pinned = {
    manifest,
    asset,
    release,
    fingerprint: "fingerprint",
    view: {
      token: null,
      expiresAt: null,
      digest: "digest",
      channel: "stable",
      current: { version: "1.0.0", buildId: "build-old", destination: dest },
      target: {
        version: release.version,
        tag: release.tag,
        notesUrl: release.notesUrl,
        asset: asset.name,
        size: asset.size,
        buildId: asset.buildId,
      },
      verification: { signed: true, keyId: "fixture" },
      noop: false,
      canApply: true,
      blockers: [],
      warnings: [],
      packs: { blockers: 0, warnings: 0 },
      drain: { active: { running: 0, queued: 0, jobs: 0 }, deadlineMs: 100, note: "" },
      backup: { estimateBytes: 0, freeBytes: 100000, scope: "", retention: "" },
      rollback: "",
    },
  };
  const state = { paused: 0, resumed: 0, handed: 0, spawned: 0, reports: [] as unknown[], quiet: () => Promise.resolve(true) };
  const gate = new MaintenanceGate({
    pause: () => {
      state.paused++;
    },
    resume: () => {
      state.resumed++;
    },
    activity: () => ({ running: 0, queued: 0, jobs: 0 }),
    quiet: () => state.quiet(),
  });
  const service = new UpgradeService({
    home: ctx.home,
    engine: ctx.engine,
    identity: () => identity,
    enabled: true,
    drainMs: 100,
    activity: () => gate.activity(),
    platform: "darwin",
    arch: "arm64",
    keys: signed.keys,
    source: {
      list: () => Promise.resolve({ status: "ok", releases: [release], etag: undefined }),
      download: (file) => {
        if (file.name === MANIFEST_FILE) return Promise.resolve(signed.bytes);
        if (file.name === SIGNATURE_FILE) return Promise.resolve(new TextEncoder().encode(signed.signature));
        return Promise.resolve(bytes);
      },
    },
  });
  if (!signedOlder) {
    service.resolve = () => Promise.resolve({ pinned, view: pinned.view });
    service.fingerprint = () => pinned.fingerprint;
  }
  const deps: CoordinatorDeps = {
    home: ctx.home,
    apiBase: "http://127.0.0.1:7777",
    service,
    engine: ctx.engine,
    gate,
    enabled: true,
    drainMs: 100,
    readinessMs: 100,
    windowMs: 0,
    stopWaitMs: 100,
    workerWaitMs: 1,
    smoke: () => Promise.resolve(true),
    report: (error) => {
      state.reports.push(error);
    },
    handoff: () => {
      state.handed++;
    },
    spawnWorker: (_old, file) => {
      state.spawned++;
      const plan = readPlan(file);
      new Journal(journalDir(ctx.home, plan.id)).append("worker-ready");
    },
  };
  const coordinator = new UpgradeCoordinator(deps);
  const request = (key = "key") => {
    const view = service.inspections.put(pinned);
    return { inspectionToken: view.token ?? "", confirm: view.digest, idempotencyKey: key };
  };
  return { ...ctx, root, dest, state, deps, pinned, service, gate, coordinator, request, identity };
}

describe("upgrade coordinator preparation", () => {
  test.each([false, true])("revalidates a newer-only review when daemon advancement is %s", async (advanced) => {
    const f = fixture(true);
    f.identity.productVersion = "1.0.0";
    const review = await f.service.inspect("1.1.0", "stable", false, true);
    expect(review.canApply).toBe(true);
    if (advanced) f.identity.productVersion = "2.0.0";
    const result = await f.coordinator.apply({
      inspectionToken: review.token ?? "",
      confirm: review.digest,
      idempotencyKey: "newer-only",
    });
    expect(result).toMatchObject(advanced ? { ok: false, code: "stale-inspection" } : { ok: true });
    expect(f.state.handed).toBe(advanced ? 0 : 1);
  });

  test("revalidates and stages a signed explicitly selected older release only after confirmation", async () => {
    const f = fixture(true);
    const review = await f.service.inspect("1.1.0", "stable", false);
    expect(review).toMatchObject({
      canApply: true,
      current: { version: "2.0.0" },
      verification: { signed: true },
      warnings: [{ code: "downgrade" }],
    });
    expect(listOperations(f.home)).toEqual([]);
    expect(
      await f.coordinator.apply({
        inspectionToken: review.token ?? "",
        confirm: review.digest,
        idempotencyKey: "older",
      }),
    ).toMatchObject({ ok: true, reused: false });
    expect(f.state.handed).toBe(1);
  });

  test("standalone apply refuses desktop ownership even when an inspection claims it is applicable", async () => {
    for (const mechanism of [false, true]) {
      const f = fixture();
      const identity = f.service.options.identity();
      identity.installation = {
        ...identity.installation,
        kind: mechanism ? "standalone-binary" : "desktop-sidecar",
        applyMechanism: mechanism ? "desktop" : "daemon",
        canApply: true,
      };
      expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "desktop-owned", status: 422 });
      expect(listOperations(f.home)).toEqual([]);
      expect(f.state).toMatchObject({ spawned: 0, paused: 0, handed: 0 });
      expect(readFileSync(f.dest, "utf8")).toBe("OLD");
    }
  });

  test("requires policy, a live review and matching confirmation before writing an operation", async () => {
    const f = fixture();
    f.deps.enabled = false;
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "upgrade-disabled" });
    f.deps.enabled = true;
    expect(await f.coordinator.apply({ ...f.request(), inspectionToken: "expired" })).toMatchObject({
      ok: false,
      code: "stale-inspection",
    });
    expect(await f.coordinator.apply({ ...f.request(), confirm: "other" })).toMatchObject({ ok: false, code: "confirm-mismatch" });
    expect(listOperations(f.home)).toEqual([]);
    expect(f.state.spawned).toBe(0);
  });

  test("rejects changed release facts and unsupported fresh inspections", async () => {
    const f = fixture();
    f.service.resolve = () => Promise.resolve({ pinned: f.pinned, view: { ...f.pinned.view, digest: "changed" } });
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "stale-inspection" });
    f.service.resolve = () => Promise.resolve({ pinned: f.pinned, view: { ...f.pinned.view, canApply: false } });
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "stale-inspection" });
    expect(listOperations(f.home)).toEqual([]);
  });

  test("stages and acknowledges the worker before draining without swapping the installation", async () => {
    const f = fixture();
    const result = await f.coordinator.apply(f.request());
    expect(result).toMatchObject({ ok: true, reused: false });
    if (!result.ok) throw new Error("apply refused");
    expect(f.coordinator.events(result.operationId, 0)?.events.map((event) => event.type)).toEqual([
      "inspected",
      "staged",
      "worker-ready",
      "draining",
      "drained",
    ]);
    expect(f.state).toMatchObject({ spawned: 1, paused: 1, handed: 1, resumed: 0 });
    expect(readFileSync(f.dest, "utf8")).toBe("OLD");
    expect(f.coordinator.operation(result.operationId)).toMatchObject({ state: "drained", display: "stopping", outcome: null });
    expect(f.coordinator.cancel(result.operationId).ok).toBe(false);
  });

  test("production acknowledgement scheduling returns the operation before drain can stop the daemon", async () => {
    const f = fixture();
    let start: (() => void) | undefined;
    f.deps.deferDrain = (run) => {
      start = run;
    };
    const result = await f.coordinator.apply(f.request());
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("apply refused");
    expect(f.state.handed).toBe(0);
    expect(f.coordinator.operation(result.operationId)?.state).toBe("draining");
    start?.();
    await Bun.sleep(0);
    expect(f.state.handed).toBe(1);
  });

  test("release revalidation failure blocks staging and installation drift during staging aborts", async () => {
    const f = fixture();
    f.service.source.list = () => Promise.reject(new Error("offline"));
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "release-unavailable" });
    expect(listOperations(f.home)).toEqual([]);
    f.service.source.list = () => Promise.resolve({ status: "ok", releases: [f.pinned.release], etag: undefined });
    f.deps.smoke = () => {
      f.service.fingerprint = () => "changed";
      return Promise.resolve(true);
    };
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "stale-inspection" });
    expect(f.state).toMatchObject({ spawned: 0, paused: 0, handed: 0 });
    expect(readFileSync(f.dest, "utf8")).toBe("OLD");
  });

  test("reuses a durable idempotency key but rejects a different review for the same key", async () => {
    const f = fixture();
    const request = f.request();
    const result = await f.coordinator.apply(request);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("apply refused");
    expect(await f.coordinator.apply(request)).toEqual({ ...result, reused: true });
    expect(await f.coordinator.apply({ ...request, confirm: "different" })).toMatchObject({ ok: false, code: "idempotency-conflict" });
    expect(f.state.spawned).toBe(1);
  });

  test("serializes callers while asynchronous revalidation is pending", async () => {
    const f = fixture();
    let resolve: (() => void) | undefined;
    const wait = new Promise<void>((done) => {
      resolve = done;
    });
    f.service.resolve = async () => {
      await wait;
      return { pinned: f.pinned, view: f.pinned.view };
    };
    const first = f.coordinator.apply(f.request("first"));
    expect(await f.coordinator.apply(f.request("second"))).toMatchObject({ ok: false, code: "busy" });
    resolve?.();
    expect((await first).ok).toBe(true);
    expect(listOperations(f.home)).toHaveLength(1);
  });

  test("string and non-Error staging rejections cannot become cleanup paths or worker candidates", async () => {
    const f = fixture();
    const marker = join(f.root, "keep");
    writeFileSync(marker, "preserved");
    for (const [index, reason] of ["offline", ".", f.dest, null, { message: "offline" }].entries()) {
      f.service.source.download = () => Promise.reject(reason);
      expect(await f.coordinator.apply(f.request(`error-${index}`))).toMatchObject({ ok: false, code: "stage-failed" });
      expect(readFileSync(marker, "utf8")).toBe("preserved");
      expect(readFileSync(f.dest, "utf8")).toBe("OLD");
    }
    expect(f.state).toMatchObject({ spawned: 0, paused: 0 });
    for (const id of listOperations(f.home)) expect(f.coordinator.operation(id)).toMatchObject({ outcome: "aborted" });
  });

  test("cleans staging and aborts if worker spawn throws or never acknowledges", async () => {
    const f = fixture();
    f.deps.spawnWorker = () => {
      throw new Error("spawn failed");
    };
    expect(await f.coordinator.apply(f.request("throws"))).toMatchObject({ ok: false, code: "handoff-failed" });
    expect(f.state.reports).toHaveLength(1);
    f.deps.spawnWorker = () => {};
    expect(await f.coordinator.apply(f.request("timeout"))).toMatchObject({ ok: false, code: "worker-unavailable" });
    for (const id of listOperations(f.home)) {
      expect(f.coordinator.operation(id)?.outcome).toBe("aborted");
      expect(existsSync(stagingPaths(f.dest, id).dir)).toBe(false);
    }
    expect(f.gate.active).toBe(false);
  });

  test("a cancelled staging operation cannot later spawn a worker or drain", async () => {
    const f = fixture();
    f.deps.smoke = () => {
      expect(f.coordinator.cancel(listOperations(f.home)[0]!)).toEqual({ ok: true });
      return Promise.resolve(true);
    };
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "cancelled" });
    const id = listOperations(f.home)[0]!;
    expect(f.coordinator.events(id, 0)?.events.map((event) => event.type)).toEqual(["inspected", "aborted"]);
    expect(existsSync(stagingPaths(f.dest, id).dir)).toBe(false);
    expect(f.state).toMatchObject({ spawned: 0, paused: 0, handed: 0 });
  });

  test("cancellation during worker acknowledgement cannot enter maintenance", async () => {
    const f = fixture();
    f.deps.spawnWorker = (_old, file) => {
      expect(f.coordinator.cancel(readPlan(file).id)).toEqual({ ok: true });
    };
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "cancelled" });
    expect(f.state).toMatchObject({ paused: 0, handed: 0 });
    for (const id of listOperations(f.home)) expect(existsSync(stagingPaths(f.dest, id).dir)).toBe(false);
  });

  test("competing maintenance after worker acknowledgement aborts without draining", async () => {
    const f = fixture();
    const spawn = f.deps.spawnWorker;
    f.deps.spawnWorker = async (old, file) => {
      await spawn(old, file);
      f.gate.holdAtBoot("other-operation");
    };
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "busy" });
    expect(f.gate.operation).toBe("other-operation");
    expect(f.state.handed).toBe(0);
  });

  test("a failed shutdown after drain keeps maintenance and marks recovery instead of resuming", async () => {
    const f = fixture();
    f.deps.handoff = () => {
      throw new Error("stop failed");
    };
    const result = await f.coordinator.apply(f.request());
    await Bun.sleep(0);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("apply refused");
    expect(f.coordinator.operation(result.operationId)).toMatchObject({ outcome: "recovery-required", error: { code: "handoff-failed" } });
    expect(f.gate.active).toBe(true);
    expect(f.state.resumed).toBe(0);
    expect(readFileSync(f.dest, "utf8")).toBe("OLD");
  });

  test("drain timeout and rejection resume intake and remove staged files before swap", async () => {
    const f = fixture();
    f.state.quiet = () => Promise.resolve(false);
    const result = await f.coordinator.apply(f.request("timeout"));
    await Bun.sleep(0);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("apply refused");
    expect(f.coordinator.operation(result.operationId)).toMatchObject({ outcome: "aborted", error: { code: "drain-timeout" } });
    expect(f.state.resumed).toBe(1);
    expect(existsSync(stagingPaths(f.dest, result.operationId).dir)).toBe(false);
    f.state.quiet = () => Promise.reject(new Error("quiet failed"));
    const rejected = await f.coordinator.apply(f.request("reject"));
    await Bun.sleep(0);
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) throw new Error("apply refused");
    expect(f.coordinator.operation(rejected.operationId)).toMatchObject({ outcome: "aborted", error: { code: "drain-failed" } });
    expect(f.state).toMatchObject({ resumed: 2, handed: 0 });
    expect(readFileSync(f.dest, "utf8")).toBe("OLD");
  });

  test("cancellation during drain prevents delayed handoff and progress replay is bounded", async () => {
    const f = fixture();
    let finish: ((value: boolean) => void) | undefined;
    f.state.quiet = () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      });
    const result = await f.coordinator.apply(f.request());
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("apply refused");
    expect(f.coordinator.cancel(result.operationId)).toEqual({ ok: true });
    finish?.(true);
    await Bun.sleep(0);
    expect(f.state).toMatchObject({ handed: 0, resumed: 1 });
    expect(existsSync(stagingPaths(f.dest, result.operationId).dir)).toBe(false);
    expect(f.gate.active).toBe(false);
    expect(f.coordinator.cancel("unknown").ok).toBe(false);
    expect(f.coordinator.operation("unknown")).toBeUndefined();
    expect(f.coordinator.events("unknown", 0)).toBeUndefined();
    expect(f.coordinator.events(result.operationId, 0, 2)).toMatchObject({ gap: true });
    expect(f.coordinator.events(result.operationId, 0, 2)?.events).toHaveLength(2);
    expect(f.coordinator.events(result.operationId, 5)?.events).toEqual([]);
  });

  test("unfinished or recovery-required operations block apply without deleting evidence", async () => {
    const f = fixture();
    const journal = new Journal(journalDir(f.home, "previous"));
    journal.append("inspected");
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "busy" });
    journal.append("recovery-required", { guidance: "keep evidence" });
    expect(await f.coordinator.apply(f.request())).toMatchObject({ ok: false, code: "recovery-required" });
    expect(f.coordinator.operation("previous")).toMatchObject({ outcome: "recovery-required", guidance: "keep evidence" });
    expect(journal.events()).toHaveLength(2);
  });
});
