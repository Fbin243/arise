import { expect, test } from "bun:test";
import { Store } from "./index.js";

test("saves schedule state, keeping the last run when a save has none", () => {
  const store = new Store();
  expect(store.cron.state("j")).toBeUndefined();
  store.cron.saveState("j", { schedule: "every 1m", next: 10, last: 5, done: false });
  store.cron.saveState("j", { schedule: "every 1m", next: 20, last: null, done: true });
  expect(store.cron.state("j")).toMatchObject({ next_run_at: 20, last_run_at: 5, done: 1 });
  store.cron.setScriptState("j", '{"n":1}');
  expect(store.cron.state("j")?.state).toBe('{"n":1}');
  store.cron.setScriptState("fresh", null);
  expect(store.cron.state("fresh")?.state).toBeNull();
});

test("records, finishes and lists runs newest first", () => {
  const store = new Store();
  const run = (id: string, startedAt: number) =>
    store.cron.insertRun({ id, jobKey: "j", jobId: "job", trigger: "manual", status: "running", startedAt, finishedAt: null, detail: "" });
  run("r1", 1);
  run("r2", 2);
  store.cron.finishRun("r1", { status: "success", finishedAt: 3, detail: "ok", events: 2 });
  expect(store.cron.run("r1")).toMatchObject({ status: "success", detail: "ok", events: 2, finished_at: 3 });
  expect(store.cron.lastRun("j")?.id).toBe("r2");
  expect(store.cron.runs("j", 10).map((r) => r.id)).toEqual(["r2", "r1"]);
  expect(store.cron.runs("j", 1)).toHaveLength(1);
  expect(store.cron.lastRun("other")).toBeUndefined();
});
