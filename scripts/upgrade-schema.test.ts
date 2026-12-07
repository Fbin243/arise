import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS } from "../packages/core/src/migrations.ts";
import { journalDir, project, readEvents } from "../packages/server/src/upgrade/journal.ts";
import { TRUSTED_RELEASE_KEYS } from "../packages/server/src/upgrade/trust.ts";
import { buildUpgradeProducts } from "./upgrade-product-composition.ts";
import { launchUpgradeProduct, waitUntil } from "./upgrade-product-running.ts";
import { cleanupFailure } from "./upgrade-cleanup-diagnostics.ts";
import { withFixtureCleanup } from "./fixture-cleanup.ts";
import { checkpoint, copyDatabase, databaseState, digest, walFrames } from "../packages/core/src/store/schema-data-fixture.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-schema-product-")));
const evidence = `${root}-evidence`;
const baseline = MIGRATIONS.length;
let products: Awaited<ReturnType<typeof buildUpgradeProducts>>;
type Daemon = Awaited<ReturnType<typeof launchUpgradeProduct>>;
mkdirSync(evidence, { mode: 0o700 });

function field(value: unknown, name: string): string {
  if (typeof value !== "object" || value === null) throw new Error("expected object");
  const result: unknown = Object.entries(value).find(([key]) => key === name)?.[1];
  if (typeof result !== "string") throw new Error(`expected string ${name}`);
  return result;
}

beforeAll(async () => {
  products = await buildUpgradeProducts(root, true);
  for (const name of ["upgrade-manifest.json", "upgrade-manifest.json.sig"]) {
    copyFileSync(join(products.releases, name), join(evidence, name));
  }
  copyFileSync(join(root, "source/packages/server/src/upgrade/trust.ts"), join(evidence, "ephemeral-public-trust.ts"));
  writeFileSync(
    join(evidence, "boundary.json"),
    JSON.stringify(
      {
        kind: "explicit-test-build-not-historical-release",
        oldSchemaIndex: baseline,
        targetSchemaIndex: baseline + 2,
        oldBinary: products.old.asset.binarySha256,
        targetBinary: products.target.asset.binarySha256,
        manifest: products.target.manifest,
      },
      null,
      2,
    ),
  );
}, 180_000);

afterAll(() => {
  if (existsSync(join(root, "migration-trace"))) copyFileSync(join(root, "migration-trace"), join(evidence, "migration-trace"));
  rmSync(root, { recursive: true, force: true });
});

async function start(name: string, options?: Parameters<typeof launchUpgradeProduct>[2]): Promise<Daemon> {
  const dir = join(root, name);
  mkdirSync(dir, { mode: 0o700 });
  const daemon = await launchUpgradeProduct(products.old.binary, dir, options);
  try {
    await waitUntil(async () => {
      try {
        return (await daemon.call("/version")).ok;
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        return false;
      }
    }, "old schema product");
    expect(await (await daemon.call("/version")).json()).toMatchObject({ productVersion: "0.9.0", schemaIndex: baseline });
    checkpoint(daemon.home);
    return daemon;
  } catch (error) {
    await daemon.stop();
    throw error;
  }
}

async function acceptedQuest(daemon: Daemon, key: string): Promise<string> {
  const saved = await daemon.call(
    "/pipelines/preservation?scope=user",
    {
      value: { steps: [{ id: "ready", uses: "facts.set", with: { values: { result: key } } }] },
    },
    "PUT",
  );
  expect(saved.status).toBe(200);
  const response = await daemon.call("/requests", { text: key, source: "fixture", pipeline: "preservation", key });
  expect(response.status).toBe(201);
  const id = field(await response.json(), "id");
  await waitUntil(async () => field(await (await daemon.call(`/quests/${id}`)).json(), "stage") === "done", "accepted quest");
  expect(await (await daemon.call(`/quests/${id}`)).json()).toMatchObject({ id, costUsd: 0, sessions: [], facts: { result: key } });
  return id;
}

function walEvidence(daemon: Daemon, name: string, quest: string): void {
  expect(statSync(join(daemon.home, "arise.db-wal")).size).toBeGreaterThan(32);
  const main = copyDatabase(daemon.home, join(evidence, name, "main-only"), false);
  const complete = copyDatabase(daemon.home, join(evidence, name, "with-wal"));
  expect(databaseState(main, quest).accepted).toBeNull();
  expect(databaseState(complete, quest).accepted).toEqual({ id: quest });
  expect(databaseState(complete).history).toEqual(Array.from({ length: baseline }, (_, idx) => idx));
}

async function apply(daemon: Daemon): Promise<string> {
  const response = await daemon.call("/upgrade/inspect", {});
  const inspection: unknown = await response.json();
  expect(inspection).toMatchObject({
    canApply: true,
    blockers: [],
    verification: { signed: true, keyId: "ephemeral-product-test" },
    current: { version: "0.9.0" },
    target: { version: "1.0.0" },
  });
  const applied = await daemon.call("/upgrade/apply", {
    inspectionToken: field(inspection, "token"),
    confirm: field(inspection, "digest"),
    idempotencyKey: crypto.randomUUID(),
  });
  const result: unknown = await applied.json();
  if (applied.status !== 202) throw new Error(`fixture apply rejected (${String(applied.status)}): ${JSON.stringify(result)}`);
  expect(applied.status).toBe(202);
  return field(result, "operationId");
}

async function outcome(daemon: Daemon, id: string, expected: string) {
  const dir = journalDir(daemon.home, id);
  const result = join(dir, "result.json");
  await waitUntil(() => existsSync(result), "schema upgrade worker completion", 60_000);
  expect(JSON.parse(readFileSync(result, "utf8"))).toEqual({ outcome: expected });
  const events = readEvents(dir);
  expect(project(events).outcome).toBe(expected);
  expect(await (await daemon.call(`/upgrade/operations/${id}`)).json()).toMatchObject({ id, outcome: expected });
  expect(await (await daemon.call(`/upgrade/operations/${id}/events?after=0`)).text()).toContain(`"type":"${expected}"`);
  return events;
}

async function candidateIsRunning(daemon: Daemon): Promise<boolean> {
  let response: Response;
  try {
    response = await daemon.call("/upgrade/readiness");
  } catch (error) {
    if (error instanceof Error) return false;
    throw error;
  }
  if (!response.ok) return false;
  const readiness: unknown = await response.json();
  return field(readiness, "buildId") === products.target.asset.buildId && field(readiness, "phase") === "running";
}

function saveOperation(daemon: Daemon, id: string | undefined, name: string): void {
  if (id === undefined) return;
  const dir = journalDir(daemon.home, id);
  writeFileSync(join(evidence, name, "events.json"), JSON.stringify(readEvents(dir), null, 2));
  const log = join(daemon.home, "logs", `upgrade-${id}.log`);
  if (existsSync(log)) copyFileSync(log, join(evidence, name, "candidate.log"));
}

async function stopWithEvidence(daemon: Daemon, id: string | undefined, name: string): Promise<void> {
  try {
    await daemon.stop(id);
  } catch (error) {
    throw cleanupFailure(error, {
      home: daemon.home,
      dest: daemon.dest,
      evidence: join(evidence, name, "cleanup-failure"),
      operation: id,
      redactions: daemon.diagnosticRedactions,
    });
  }
}

function snapshotState(daemon: Daemon, id: string, name: string, quest: string): void {
  const input = join(root, "snapshot-input");
  const main = copyDatabase(input, join(evidence, name, "snapshot-input-main"), false);
  const wal = copyDatabase(input, join(evidence, name, "snapshot-input-wal"));
  expect(databaseState(main, quest).accepted).toBeNull();
  expect(databaseState(wal, quest).accepted).toEqual({ id: quest });
  const tree = join(daemon.home, "backups/upgrades", id, "tree");
  expect(existsSync(join(tree, "arise.db-wal"))).toBe(false);
  const file = copyDatabase(tree, join(evidence, name, "snapshot"));
  expect(databaseState(file, quest)).toMatchObject({
    accepted: { id: quest },
    boundary: [],
    integrity: { integrity_check: "ok" },
    history: Array.from({ length: baseline }, (_, idx) => idx),
  });
}

async function refusesNewerDatabase(source: string): Promise<void> {
  const dir = join(root, "schema-newer");
  copyDatabase(source, join(dir, "os-home/data"));
  const daemon = await launchUpgradeProduct(products.old.binary, dir);
  try {
    await waitUntil(() => daemon.child.exitCode !== null || daemon.child.signalCode !== null, "old schema refusal");
    expect(await daemon.child.exited).not.toBe(0);
    const log = readFileSync(join(dir, "initial-daemon.log"), "utf8");
    expect(log).toContain(`database is newer than this arise (schema ${String(baseline + 1)} > ${String(baseline - 1)})`);
    writeFileSync(join(evidence, "schema-newer.log"), log);
    expect(databaseState(copyDatabase(daemon.home, join(evidence, "schema-newer"))).history).toEqual(
      Array.from({ length: baseline + 2 }, (_, idx) => idx),
    );
  } finally {
    await daemon.stop();
  }
}

async function refusesPostcommitRecovery(daemon: Daemon, id: string): Promise<void> {
  const before = digest(daemon.dest);
  const child = Bun.spawn([daemon.dest, "__arise-upgrade-recover", id], {
    cwd: root,
    env: { HOME: join(root, "postcommit/os-home"), ARISE_HOME: daemon.home, PATH: "/usr/bin:/bin", TMPDIR: root },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  writeFileSync(join(evidence, "postcommit", "offline-recovery.log"), `${stdout}\n${stderr}`);
  expect(exit).not.toBe(0);
  expect(stderr).toContain("commit may have enabled work; offline recovery will not restore data");
  expect(digest(daemon.dest)).toBe(before);
}

test("signed schema upgrade preserves WAL-only data after a slow worker start", async () => {
  const name = "success";
  const daemon = await start(name, { slowWorker: true });
  let id: string | undefined;
  await withFixtureCleanup(
    async () => {
      const quest = await acceptedQuest(daemon, name);
      writeFileSync(join(daemon.home, "state", "preserved-data"), "before-upgrade");
      walEvidence(daemon, name, quest);
      id = await apply(daemon);
      const events = await outcome(daemon, id, "committed");
      expect(events.map((event) => event.type)).toEqual(
        expect.arrayContaining(["worker-ready", "drained", "backed-up", "swapped", "validating", "committing"]),
      );
      snapshotState(daemon, id, name, quest);
      const state = databaseState(copyDatabase(daemon.home, join(evidence, name, "candidate")), quest);
      expect(state).toMatchObject({
        accepted: { id: quest },
        boundary: [{ id: "pending" }, { id: "prefix" }],
        integrity: { integrity_check: "ok" },
      });
      expect(state.history).toEqual(Array.from({ length: baseline + 2 }, (_, idx) => idx));
      expect(await (await daemon.call("/version")).json()).toMatchObject({
        productVersion: "1.0.0",
        schemaIndex: baseline + 2,
        buildId: products.target.asset.buildId,
      });
      expect(digest(daemon.dest)).toBe(products.target.asset.binarySha256);
      expect(readFileSync(join(daemon.home, "state", "preserved-data"), "utf8")).toBe("before-upgrade");
      expect(await (await fetch(daemon.url)).text()).toContain('<div id="root">');
      expect(await (await daemon.call("/upgrade/readiness")).json()).toMatchObject({ phase: "running", integrity: "ok" });
      expect(project(events).warnings).toEqual([]);
      expect(TRUSTED_RELEASE_KEYS.map((key) => key.keyId)).not.toContain("ephemeral-product-test");
      await refusesNewerDatabase(join(evidence, name, "candidate"));
    },
    async () => {
      saveOperation(daemon, id, name);
      await stopWithEvidence(daemon, id, name);
    },
  );
}, 240_000);

test("signed candidate precommit health refusal restores real old binary and application state with failed evidence", async () => {
  const name = "rollback";
  const daemon = await start(name);
  let id: string | undefined;
  mkdirSync(join(evidence, name), { recursive: true });
  await withFixtureCleanup(
    async () => {
      const quest = await acceptedQuest(daemon, "before-rollback");
      writeFileSync(join(daemon.home, "state", "preserved-data"), "before-rollback");
      writeFileSync(products.fault, "candidate-only");
      id = await apply(daemon);
      const events = await outcome(daemon, id, "rolled-back");
      expect(events.map((event) => event.type)).toEqual(
        expect.arrayContaining(["rolling-back", "data-restored", "binary-restored", "resuming"]),
      );
      expect(events.some((event) => event.type === "committed")).toBe(false);
      expect(digest(daemon.dest)).toBe(products.old.asset.binarySha256);
      expect(await (await daemon.call("/version")).json()).toMatchObject({ productVersion: "0.9.0" });
      expect(readFileSync(join(daemon.home, "state", "preserved-data"), "utf8")).toBe("before-rollback");
      expect(await (await daemon.call(`/quests/${quest}`)).json()).toMatchObject({ id: quest, facts: { result: "before-rollback" } });
      expect(existsSync(join(daemon.home, "backups/upgrades", id, "failed"))).toBe(true);
      expect(existsSync(join(daemon.home, "state", "candidate-mutation"))).toBe(false);
      expect(readFileSync(join(daemon.home, "backups/upgrades", id, "failed/tree/state/candidate-mutation"), "utf8")).toBe(
        "fixture-candidate-state",
      );
    },
    async () => {
      rmSync(products.fault, { force: true });
      saveOperation(daemon, id, name);
      await stopWithEvidence(daemon, id, name);
    },
  );
}, 240_000);

for (const mode of ["death"]) {
  test(`signed schema pending migration ${mode} restores compatible binary/data and preserves committed-prefix evidence`, async () => {
    const daemon = await start(mode);
    let id: string | undefined;
    await withFixtureCleanup(
      async () => {
        const quest = await acceptedQuest(daemon, mode);
        walEvidence(daemon, mode, quest);
        writeFileSync(join(root, "migration-fault"), mode);
        id = await apply(daemon);
        const events = await outcome(daemon, id, "rolled-back");
        expect(events.map((event) => event.type)).toEqual(
          expect.arrayContaining(["rolling-back", "data-restored", "binary-restored", "resuming"]),
        );
        expect(events.some((event) => event.type === "committed")).toBe(false);
        snapshotState(daemon, id, mode, quest);
        const failed = join(daemon.home, "backups/upgrades", id, "failed/tree");
        const preserved = copyDatabase(failed, join(evidence, mode, "failed"));
        if (mode === "death") {
          const frames = walFrames(`${preserved}-wal`);
          writeFileSync(join(evidence, mode, "failed-wal-frames.json"), JSON.stringify(frames, null, 2));
          expect(frames.lastBoundary).toBeGreaterThan(0);
          expect(frames.pendingFrames).toBeGreaterThan(0);
        }
        const state = databaseState(preserved, quest);
        expect(state).toMatchObject({ accepted: { id: quest }, boundary: [{ id: "prefix" }], integrity: { integrity_check: "ok" } });
        expect(state.history).toEqual(Array.from({ length: baseline + 1 }, (_, idx) => idx));
        expect(databaseState(copyDatabase(daemon.home, join(evidence, mode, "restored")), quest)).toMatchObject({
          accepted: { id: quest },
          boundary: [],
          history: Array.from({ length: baseline }, (_, idx) => idx),
        });
        expect(digest(daemon.dest)).toBe(products.old.asset.binarySha256);
        expect(await (await daemon.call("/version")).json()).toMatchObject({ productVersion: "0.9.0", schemaIndex: baseline });
        await acceptedQuest(daemon, `${mode}-after-rollback`);
      },
      async () => {
        rmSync(join(root, "migration-fault"), { force: true });
        saveOperation(daemon, id, mode);
        await stopWithEvidence(daemon, id, mode);
      },
    );
  }, 240_000);
}

test("cross-schema postcommit health loss preserves accepted new-schema data without destructive restore", async () => {
  const name = "postcommit";
  const daemon = await start(name, { postcommitFault: true });
  let id: string | undefined;
  mkdirSync(join(evidence, name));
  await withFixtureCleanup(
    async () => {
      id = await apply(daemon);
      await waitUntil(() => candidateIsRunning(daemon), "candidate accepting work");
      const quest = await acceptedQuest(daemon, name);
      writeFileSync(products.fault, "after-commit");
      const events = await outcome(daemon, id, "committed");
      expect(await (await daemon.call("/upgrade/readiness")).json()).toMatchObject({ phase: "maintenance", schemaIndex: baseline + 2 });
      expect(events.some((event) => event.type === "note")).toBe(true);
      expect(events.some((event) => event.type === "data-restored")).toBe(false);
      expect(digest(daemon.dest)).toBe(products.target.asset.binarySha256);
      expect(databaseState(copyDatabase(daemon.home, join(evidence, name, "preserved")), quest)).toMatchObject({
        accepted: { id: quest },
        history: Array.from({ length: baseline + 2 }, (_, idx) => idx),
      });
      expect(existsSync(join(daemon.home, "backups/upgrades", id, "failed"))).toBe(false);
      await refusesPostcommitRecovery(daemon, id);
      expect(databaseState(copyDatabase(daemon.home, join(evidence, name, "after-recovery-refusal")), quest).accepted).toEqual({
        id: quest,
      });
    },
    async () => {
      rmSync(products.fault, { force: true });
      saveOperation(daemon, id, name);
      await stopWithEvidence(daemon, id, name);
    },
  );
}, 240_000);
