import { expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "../app/automation-support.js";
import type { QuestService } from "../app/quest-service.js";
import { scenarioApi } from "./app.js";

const JOB = "enabled: true\nthen: { uses: event.emit, with: { event: custom.beat } }\n";
const SAVE = "/cron/beat?scope=user";
const HISTORY = "/cron/beat/runs";
const DEDUPE = "cron:beat";

function requests(engine: QuestService, dir: string) {
  const api = scenarioApi(engine, dir);
  return async (method: string, path: string, raw?: string) => {
    const res = await api(
      new Request(`http://localhost/api${path}`, {
        method,
        headers: { authorization: `Bearer ${engine.env("ARISE_API_TOKEN")}`, "content-type": "application/json" },
        body: raw === undefined ? null : JSON.stringify({ raw }),
      }),
    );
    return { status: res.status, data: (await res.json()) as unknown };
  };
}

async function removeSchedule(engine: QuestService, dir: string): Promise<number> {
  const call = requests(engine, dir);
  expect(await call("PUT", SAVE, `schedule: in 10s\n${JOB}`)).toMatchObject({ status: 200 });
  const queued = engine.store.jobs.byDedupe(DEDUPE);
  if (queued === undefined) throw new Error("expected a queued cron occurrence");
  expect(queued.runAt).toBe(Date.now() + 10_000);

  expect(await call("PUT", SAVE, JOB)).toMatchObject({ status: 200 });
  expect(engine.store.jobs.byDedupe(DEDUPE)).toBeUndefined();
  expect(engine.store.cron.state("beat")).toMatchObject({ schedule: null, next_run_at: null });
  expect(await call("GET", "/cron")).toMatchObject({
    status: 200,
    data: { items: [expect.objectContaining({ key: "beat", enabled: true, schedule: null, nextRunAt: null, lastRun: null })] },
  });
  expect(await call("GET", HISTORY)).toEqual({ status: 200, data: { key: "beat", runs: [] } });
  return queued.runAt;
}

async function verifyManualOnly(engine: QuestService, dir: string) {
  const call = requests(engine, dir);
  const events = () => engine.store.events.bus(["custom.beat"], 0);
  await engine.worker.tick(Date.now());
  await engine.worker.idle();
  await engine.automation.cron.idle();
  expect(await call("GET", HISTORY)).toEqual({ status: 200, data: { key: "beat", runs: [] } });
  expect(events()).toEqual([]);

  const manual = expect.objectContaining({ trigger: "manual", status: "success", events: 1 });
  expect(await call("POST", "/cron/beat/run")).toMatchObject({ status: 200, data: { run: manual } });
  expect(await call("GET", HISTORY)).toEqual({ status: 200, data: { key: "beat", runs: [manual] } });
}

it.each([
  { label: "on the original service", restart: false },
  { label: "after recovery", restart: true },
])("cancels a queued cron occurrence when saved without a schedule $label", async ({ restart }) => {
  const dir = mkdtempSync(join(tmpdir(), "arise-reg-cron-"));
  const db = { dir, dbPath: join(dir, "arise.db") };
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    let { engine } = setup({}, db);
    try {
      await engine.recover();
      const deadline = await removeSchedule(engine, dir);
      if (restart) {
        engine.close();
        engine = setup({}, db).engine;
        await engine.recover();
      }
      now = deadline + 1;
      await verifyManualOnly(engine, dir);
      expect(engine.store.events.bus(["custom.beat"], 0)).toHaveLength(1);
    } finally {
      engine.close();
    }
  } finally {
    Date.now = realNow;
    rmSync(dir, { recursive: true, force: true });
  }
});
