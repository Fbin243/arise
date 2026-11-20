import { expect, test } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../store/index.js";
import { JOB_CRON, JOB_WATCH } from "./kinds.js";
import { JobWorker } from "./worker.js";

test("same-key enqueue while leased survives complete for three dues and after reopen", async () => {
  const file = join(tmpdir(), `arise-recur-${String(Date.now())}.db`);
  const fired: number[] = [];
  let now = 100;
  const store = new Store(file);
  const worker = new JobWorker(
    store,
    {
      [JOB_CRON]: async () => {
        fired.push(now);
        worker.enqueue({ kind: JOB_CRON, payload: { n: fired.length }, runAt: now + 100, dedupeKey: "cron:k" });
      },
    },
    { now: () => now, owner: "w1" },
  );
  worker.enqueue({ kind: JOB_CRON, payload: { n: 0 }, runAt: 100, dedupeKey: "cron:k" });
  expect(await worker.tick(100)).toHaveLength(1);
  expect(fired).toEqual([100]);
  expect(store.jobs.byDedupe("cron:k")?.runAt).toBe(200);
  now = 200;
  expect(await worker.tick(200)).toHaveLength(1);
  now = 300;
  expect(await worker.tick(300)).toHaveLength(1);
  expect(fired).toEqual([100, 200, 300]);
  expect(store.jobs.byDedupe("cron:k")?.runAt).toBe(400);
  store.close();
  const reopened = new Store(file);
  const again: number[] = [];
  now = 400;
  const recovered = new JobWorker(
    reopened,
    {
      [JOB_CRON]: async () => {
        again.push(now);
        recovered.enqueue({ kind: JOB_CRON, payload: {}, runAt: now + 100, dedupeKey: "cron:k" });
      },
    },
    { now: () => now, owner: "w2" },
  );
  expect(await recovered.tick(400)).toHaveLength(1);
  expect(again).toEqual([400]);
  expect(reopened.jobs.byDedupe("cron:k")?.runAt).toBe(500);
  reopened.close();
});

test("watch jobs reschedule the same way across three dues", async () => {
  const fired: number[] = [];
  let now = 10;
  const store = new Store();
  const worker = new JobWorker(
    store,
    {
      [JOB_WATCH]: async () => {
        fired.push(now);
        worker.enqueue({ kind: JOB_WATCH, payload: { instanceId: "w" }, runAt: now + 10, dedupeKey: "watch:w" });
      },
    },
    { now: () => now, owner: "w1" },
  );
  worker.enqueue({ kind: JOB_WATCH, payload: { instanceId: "w" }, runAt: 10, dedupeKey: "watch:w" });
  for (const at of [10, 20, 30]) {
    now = at;
    expect(await worker.tick(at)).toHaveLength(1);
  }
  expect(fired).toEqual([10, 20, 30]);
  expect(store.jobs.byDedupe("watch:w")?.runAt).toBe(40);
});
