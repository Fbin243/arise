import { expect, test } from "bun:test";
import { Store } from "../store/index.js";
import { JOB_QUEST_RUN } from "./kinds.js";
import { JobWorker } from "./worker.js";

test("claims due jobs, retries failures with backoff and dedupes", async () => {
  const store = new Store();
  const seen: string[] = [];
  let fails = 1;
  const worker = new JobWorker(
    store,
    {
      [JOB_QUEST_RUN]: async (job) => {
        const id = job.payload["questId"];
        if (typeof id !== "string") throw new Error("missing quest");
        if (fails > 0) {
          fails -= 1;
          throw new Error("boom");
        }
        seen.push(id);
      },
    },
    { now: () => 1000, random: () => 0.5, maxAttempts: 3 },
  );
  worker.enqueue({ kind: JOB_QUEST_RUN, payload: { questId: "q1" }, dedupeKey: "quest:q1:run" });
  worker.enqueue({ kind: JOB_QUEST_RUN, payload: { questId: "q1" }, dedupeKey: "quest:q1:run" });
  expect(await worker.tick(1000)).toHaveLength(1);
  expect(seen).toEqual([]);
  const retryAt = store.jobs.due(10_000)[0]?.runAt ?? 0;
  expect(retryAt).toBeGreaterThan(1000);
  expect(await worker.tick(retryAt)).toHaveLength(1);
  expect(seen).toEqual(["q1"]);
  expect(store.jobs.due(retryAt)).toEqual([]);
});

test("unknown kinds are marked failed and idle waits for in-flight work", async () => {
  const store = new Store();
  const worker = new JobWorker(store, {}, { now: () => 1 });
  const id = worker.enqueue({ kind: "nope", payload: {}, dedupeKey: "nope:1" });
  expect(await worker.tick(1)).toHaveLength(1);
  expect(store.jobs.due(1)).toEqual([]);
  expect(store.jobs.get(id ?? "")).toMatchObject({ failed: 1, lastError: "unknown kind nope" });
  await worker.idle();
});

test("exhausted retries keep a failed row instead of deleting it", async () => {
  const store = new Store();
  const worker = new JobWorker(
    store,
    {
      boom: async () => {
        throw new Error("still bad");
      },
    },
    { now: () => 1, random: () => 0, maxAttempts: 1 },
  );
  const id = worker.enqueue({ kind: "boom", payload: {} });
  expect(await worker.tick(1)).toHaveLength(1);
  expect(store.jobs.get(id ?? "")).toMatchObject({ failed: 1, lastError: "still bad" });
  expect(store.jobs.due(1)).toEqual([]);
});

test("a long handler keeps its lease so a second tick cannot run it again", async () => {
  const store = new Store();
  let runs = 0;
  const worker = new JobWorker(
    store,
    {
      slow: async () => {
        runs += 1;
        await Bun.sleep(120);
      },
    },
    { leaseMs: 30 },
  );
  const id = worker.enqueue({ kind: "slow", payload: {}, runAt: 0 });
  const first = worker.tick(Date.now());
  await Bun.sleep(80);
  expect(await worker.tick(Date.now())).toEqual([]);
  expect(store.jobs.get(id ?? "")?.leaseOwner).not.toBeNull();
  await first;
  expect(runs).toBe(1);
  expect(store.jobs.get(id ?? "")).toBeUndefined();
});

test("a job reclaimed after too many interrupted leases fails visibly and reports it", async () => {
  const store = new Store();
  const reported: string[] = [];
  const worker = new JobWorker(
    store,
    { work: async () => undefined },
    { maxAttempts: 2, onFail: (job, detail) => reported.push(`${job.kind}:${detail}`) },
  );
  const id = worker.enqueue({ kind: "work", payload: {}, runAt: 0 });
  store.jobs.claim("dead-1", 1, 5);
  store.jobs.claim("dead-2", 10, 5);
  store.jobs.claim("dead-3", 20, 5);
  expect(await worker.tick(100)).toHaveLength(1);
  expect(store.jobs.get(id ?? "")).toMatchObject({ failed: 1 });
  expect(reported).toEqual(["work:gave up after 3 interrupted or failed attempts"]);
});

test("two default workers on one store never share a claim token, so a stale ack cannot touch the new owner", async () => {
  const store = new Store();
  const gate: { release: () => void } = { release: () => undefined };
  const blocked = new Promise<void>((resolve) => {
    gate.release = resolve;
  });
  const ran: string[] = [];
  const a = new JobWorker(store, { work: async () => blocked }, { leaseMs: 30_000 });
  const b = new JobWorker(
    store,
    {
      work: async () => {
        ran.push("b");
        await blocked;
      },
    },
    { leaseMs: 30_000 },
  );
  const id = a.enqueue({ kind: "work", payload: {}, runAt: 0 });
  const first = a.tick(0);
  await Bun.sleep(5);
  const holderA = store.jobs.get(id ?? "")?.leaseOwner;
  const second = b.tick(40_000);
  await Bun.sleep(5);
  const holderB = store.jobs.get(id ?? "")?.leaseOwner;
  expect(ran).toEqual(["b"]);
  expect(holderA).not.toBe(holderB);
  store.jobs.complete(id ?? "", holderA ?? "");
  store.jobs.retry(id ?? "", 1, holderA ?? "", "stale");
  expect(store.jobs.fail(id ?? "", "stale", holderA ?? "")).toBe("stale");
  expect(store.jobs.get(id ?? "")).toMatchObject({ leaseOwner: holderB, failed: 0, lastError: null });
  gate.release();
  await Promise.all([first, second]);
  expect(store.jobs.get(id ?? "")).toBeUndefined();
});

test("a restarted worker with the same owner name reclaims an expired lease under a fresh token", async () => {
  const store = new Store();
  const id = store.jobs.enqueue({ kind: "work", payload: {}, runAt: 0 });
  store.jobs.claim("daemon:dead", 0, 10);
  const seen: Array<string | null | undefined> = [];
  const restarted = new JobWorker(
    store,
    {
      work: async (job) => {
        seen.push(store.jobs.get(job.id)?.leaseOwner);
      },
    },
    { owner: "daemon", leaseMs: 10 },
  );
  expect(await restarted.tick(1000)).toHaveLength(1);
  expect(seen[0]?.startsWith("daemon:")).toBe(true);
  expect(seen[0]).not.toBe("daemon:dead");
  expect(store.jobs.get(id ?? "")).toBeUndefined();
});

test("a retry is scheduled from the moment the handler failed, not from the moment it was claimed", async () => {
  const store = new Store();
  const clock = { now: 0 };
  const worker = new JobWorker(
    store,
    {
      slow: async () => {
        clock.now = 5000;
        throw new Error("late failure");
      },
    },
    { now: () => clock.now, random: () => 0.5 },
  );
  const id = worker.enqueue({ kind: "slow", payload: {}, runAt: 0 });
  await worker.tick();
  expect(store.jobs.get(id ?? "")?.runAt).toBe(6000);
});
