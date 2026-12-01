import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { journalDir, project, readEvents } from "../packages/server/src/upgrade/journal.ts";
import { TRUSTED_RELEASE_KEYS } from "../packages/server/src/upgrade/trust.ts";
import { buildUpgradeProducts } from "./upgrade-product-composition.ts";
import { launchUpgradeProduct, waitUntil } from "./upgrade-product-running.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-upgrade-product-")));
let products: Awaited<ReturnType<typeof buildUpgradeProducts>>;
function stringField(value: unknown, name: string): string {
  if (typeof value !== "object" || value === null) throw new Error("expected fixture response object");
  const field: unknown = Object.entries(value).find(([key]) => key === name)?.[1];
  if (typeof field !== "string") throw new Error(`expected fixture response string: ${name}`);
  return field;
}
const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

beforeAll(async () => {
  products = await buildUpgradeProducts(root);
}, 180_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function start(name: string) {
  const dir = join(root, name);
  mkdirSync(dir, { mode: 0o700 });
  const daemon = await launchUpgradeProduct(products.old.binary, dir);
  try {
    await waitUntil(async () => {
      try {
        return (await daemon.call("/version")).ok;
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        return false;
      }
    }, "old daemon readiness");
    return daemon;
  } catch (error) {
    await daemon.stop();
    throw error;
  }
}

async function apply(daemon: Awaited<ReturnType<typeof start>>) {
  const inspection = await daemon.call("/upgrade/inspect", {});
  const raw: unknown = await inspection.json();
  expect(raw).toMatchObject({ canApply: true, blockers: [], current: { version: "0.9.0" }, target: { version: "1.0.0" } });
  expect(raw).toMatchObject({ verification: { signed: true, keyId: "ephemeral-product-test" } });
  const response = await daemon.call("/upgrade/apply", {
    inspectionToken: stringField(raw, "token"),
    confirm: stringField(raw, "digest"),
    idempotencyKey: crypto.randomUUID(),
  });
  expect(response.status).toBe(202);
  return stringField(await response.json(), "operationId");
}

async function outcome(daemon: Awaited<ReturnType<typeof start>>, id: string, expected: string) {
  const dir = journalDir(daemon.home, id);
  await waitUntil(() => project(readEvents(dir)).outcome !== null, "durable outcome", 45_000);
  expect(project(readEvents(dir)).outcome).toBe(expected);
  const response = await daemon.call(`/upgrade/operations/${id}`);
  expect(await response.json()).toMatchObject({ id, outcome: expected });
  const stream = await daemon.call(`/upgrade/operations/${id}/events?after=0`);
  const text = await stream.text();
  expect(text).toContain("event: upgrade");
  expect(text).toContain(`"type":"${expected}"`);
  return readEvents(dir);
}

async function acceptedQuest(daemon: Awaited<ReturnType<typeof start>>, key: string) {
  const saved = await daemon.call(
    "/pipelines/preservation?scope=user",
    { value: { steps: [{ id: "ready", uses: "facts.set", with: { values: { result: key } } }] } },
    "PUT",
  );
  expect(saved.status).toBe(200);
  const accepted = await daemon.call("/requests", {
    text: "Preserve accepted product database work",
    source: "fixture",
    pipeline: "preservation",
    key,
  });
  expect(accepted.status).toBe(201);
  const quest = stringField(await accepted.json(), "id");
  await waitUntil(async () => {
    const detail: unknown = await (await daemon.call(`/quests/${quest}`)).json();
    return stringField(detail, "stage") === "done";
  }, "newly accepted quest");
  expect(await (await daemon.call(`/quests/${quest}`)).json()).toMatchObject({
    id: quest,
    costUsd: 0,
    sessions: [],
    facts: { result: key },
  });
  return quest;
}

test("signed old compiled product upgrades through real worker, maintenance, HTTP identity and operation SSE", async () => {
  const daemon = await start("success");
  let id: string | undefined;
  try {
    expect(await (await daemon.call("/version")).json()).toMatchObject({ productVersion: "0.9.0", installation: { canApply: true } });
    const quest = await acceptedQuest(daemon, "before-upgrade");
    writeFileSync(join(daemon.home, "preserved-data"), "before-upgrade");
    const operation = await apply(daemon);
    id = operation;
    const events = await outcome(daemon, id, "committed");
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining(["drained", "backed-up", "swapped", "candidate-started", "committing"]),
    );
    expect(await (await daemon.call("/version")).json()).toMatchObject({ productVersion: "1.0.0", buildId: products.target.asset.buildId });
    expect(digest(daemon.dest)).toBe(products.target.asset.binarySha256);
    expect(readFileSync(join(daemon.home, "preserved-data"), "utf8")).toBe("before-upgrade");
    expect(await (await daemon.call(`/quests/${quest}`)).json()).toMatchObject({ id: quest, facts: { result: "before-upgrade" } });
    expect(await (await fetch(daemon.url)).text()).toContain('<div id="root">');
    await waitUntil(() => existsSync(join(journalDir(daemon.home, operation), "result.json")), "healthy observation window", 35_000);
    expect(project(readEvents(journalDir(daemon.home, id))).warnings).toEqual([]);
    expect(await (await daemon.call("/upgrade/readiness")).json()).toMatchObject({ phase: "running", integrity: "ok" });
    expect(TRUSTED_RELEASE_KEYS).toEqual([]);
  } finally {
    await daemon.stop(id);
  }
}, 90_000);

test("signed candidate precommit health refusal restores real old binary and whole-home data with failed evidence", async () => {
  const daemon = await start("rollback");
  let id: string | undefined;
  try {
    const quest = await acceptedQuest(daemon, "before-rollback");
    writeFileSync(join(daemon.home, "preserved-data"), "before-rollback");
    writeFileSync(products.fault, "candidate-only");
    id = await apply(daemon);
    const events = await outcome(daemon, id, "rolled-back");
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining(["rolling-back", "data-restored", "binary-restored", "resuming"]),
    );
    expect(events.some((event) => event.type === "committed")).toBe(false);
    expect(digest(daemon.dest)).toBe(products.old.asset.binarySha256);
    expect(await (await daemon.call("/version")).json()).toMatchObject({ productVersion: "0.9.0" });
    expect(readFileSync(join(daemon.home, "preserved-data"), "utf8")).toBe("before-rollback");
    expect(await (await daemon.call(`/quests/${quest}`)).json()).toMatchObject({ id: quest, facts: { result: "before-rollback" } });
    expect(existsSync(join(daemon.home, "backups/upgrades", id, "failed"))).toBe(true);
    expect(existsSync(join(daemon.home, "candidate-mutation"))).toBe(false);
    expect(readFileSync(join(daemon.home, "backups/upgrades", id, "failed/tree/candidate-mutation"), "utf8")).toBe(
      "fixture-candidate-state",
    );
  } finally {
    rmSync(products.fault, { force: true });
    await daemon.stop(id);
  }
}, 90_000);

test("postcommit candidate health loss holds real daemon without restoring newly accepted data or old binary", async () => {
  const daemon = await start("postcommit");
  let id: string | undefined;
  try {
    id = await apply(daemon);
    await outcome(daemon, id, "committed");
    const quest = await acceptedQuest(daemon, "accepted-after-commit");
    writeFileSync(join(daemon.home, "accepted-after-commit"), "must-survive");
    writeFileSync(products.fault, "after-commit");
    const dir = journalDir(daemon.home, id);
    await waitUntil(() => readEvents(dir).some((event) => event.type === "note"), "postcommit hold");
    expect(await (await daemon.call("/upgrade/readiness")).json()).toMatchObject({ phase: "maintenance" });
    expect(project(readEvents(dir)).outcome).toBe("committed");
    expect(readEvents(dir).some((event) => event.type === "data-restored")).toBe(false);
    expect(digest(daemon.dest)).toBe(products.target.asset.binarySha256);
    expect(readFileSync(join(daemon.home, "accepted-after-commit"), "utf8")).toBe("must-survive");
    expect(await (await daemon.call(`/quests/${quest}`)).json()).toMatchObject({
      id: quest,
      facts: { result: "accepted-after-commit" },
    });
    expect(existsSync(join(daemon.home, "backups/upgrades", id, "failed"))).toBe(false);
  } finally {
    rmSync(products.fault, { force: true });
    await daemon.stop(id);
  }
}, 90_000);
