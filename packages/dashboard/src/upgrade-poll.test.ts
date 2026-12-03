import { expect, test } from "bun:test";
import { ApiError } from "@arise/client";
import { pollUpgrade } from "./upgrade-poll";
import { operationFixture } from "./upgrade-fixtures";

const settle = () => Bun.sleep(1);

test("monitor reconnects snapshots with backoff, rejects regression and stops on rollback", async () => {
  const pending: (() => void)[] = [];
  const statuses: string[] = [];
  const seqs: number[] = [];
  let calls = 0;
  const stop = pollUpgrade({
    id: "operation-fixture", status: (s) => statuses.push(s), update: (o) => seqs.push(o.seq),
    read: () => {
      calls += 1;
      if (calls === 1) return Promise.reject(new Error("restart"));
      if (calls === 2) return Promise.resolve(operationFixture({ seq: 5 }));
      if (calls === 3) return Promise.resolve(operationFixture({ seq: 4 }));
      return Promise.resolve(operationFixture({ seq: 6, outcome: "rolled-back", state: "rolled-back" }));
    },
    schedule: (run) => { pending.push(run); return setTimeout(() => {}, 0); },
  });
  await settle();
  for (let i = 0; i < 3; i += 1) { pending.shift()?.(); await settle(); }
  stop();
  expect(statuses.join()).toContain("reconnecting");
  expect(seqs).toEqual([5, 6]);
  expect(pending).toHaveLength(0);
});

test.each([401, 403])("monitor stops rather than replaying a write on auth %s", async (status) => {
  let scheduled = 0;
  const messages: string[] = [];
  const stop = pollUpgrade({
    id: "operation-fixture", status: (s) => messages.push(s), update: () => { throw new Error("unexpected"); },
    read: () => Promise.reject(new ApiError("expired", status)),
    schedule: () => { scheduled += 1; return setTimeout(() => {}, 0); },
  });
  await settle();
  stop();
  expect(scheduled).toBe(0);
  expect(messages.join()).toContain("Sign in again");
});

test.each([
  [404, "not-found", [1, 0]],
  [404, "http_error", [0, 1]],
  [503, "upgrade-unavailable", [0, 1]],
])("only the operation's own 404 stops monitoring: %s %s", async (status, code, expected) => {
  let missing = 0;
  let scheduled = 0;
  const stop = pollUpgrade({
    id: "operation-fixture", status: () => {}, update: () => {},
    missing: () => { missing += 1; },
    read: () => Promise.reject(new ApiError("snapshot failed", status, [], { code })),
    schedule: () => { scheduled += 1; return setTimeout(() => {}, 0); },
  });
  await settle();
  stop();
  expect([missing, scheduled]).toEqual(expected);
});

test("unmount aborts pending read and suppresses late state changes", async () => {
  let signal: AbortSignal | undefined;
  let resolve: ((value: ReturnType<typeof operationFixture>) => void) | undefined;
  const updates: number[] = [];
  const stop = pollUpgrade({
    id: "operation-fixture", status: () => {}, update: (o) => updates.push(o.seq),
    read: (_id, request) => { signal = request; return new Promise((done) => { resolve = done; }); },
  });
  stop();
  resolve?.(operationFixture());
  await settle();
  expect(signal?.aborted).toBe(true);
  expect(updates).toEqual([]);
});

test("wrong operation and deadline stop with explicit guidance", async () => {
  let time = 0;
  const messages: string[] = [];
  let next: (() => void) | undefined;
  const stop = pollUpgrade({
    id: "operation-fixture", now: () => time, status: (s) => messages.push(s), update: () => {},
    read: () => Promise.resolve(operationFixture()),
    schedule: (run) => { next = run; return setTimeout(() => {}, 0); },
  });
  await settle();
  time = 600_000;
  next?.();
  await settle();
  stop();
  expect(messages.join()).toContain("deadline");
  const wrong = pollUpgrade({
    id: "different-operation", status: (s) => messages.push(s), update: () => {},
    read: () => Promise.resolve(operationFixture()),
  });
  await settle();
  wrong();
  expect(messages.join()).toContain("different operation");
});

test("10,000 SSE hints coalesce a snapshot read, gap reconciles and cleanup closes the stream", async () => {
  const target = new EventTarget();
  let closed = 0;
  let reads = 0;
  let url = "";
  let next: (() => void) | undefined;
  let scheduled = 0;
  const stream = {
    addEventListener: target.addEventListener.bind(target),
    onerror: null as ((event: Event) => void) | null,
    close: () => { closed += 1; },
  };
  const stop = pollUpgrade({
    id: "operation-fixture", status: () => {}, update: () => {},
    read: () => { reads += 1; return Promise.resolve(operationFixture({ seq: reads })); },
    stream: (path) => { url = path; return stream; },
    schedule: (run) => { scheduled += 1; next = run; return setTimeout(() => {}, 0); },
  });
  await settle();
  for (let i = 0; i < 10_000; i += 1) target.dispatchEvent(new Event("upgrade"));
  expect(reads).toBe(1);
  expect(scheduled).toBe(2);
  expect(url).toBe("/api/upgrade/operations/operation-fixture/events?after=1");
  next?.();
  await settle();
  expect(reads).toBe(2);
  target.dispatchEvent(new Event("snapshot"));
  next?.();
  await settle();
  expect(reads).toBe(3);
  stop();
  expect(closed).toBe(1);
});

test("committed observation retains late health warnings throughout the production health window", async () => {
  let time = 0;
  let next: (() => void) | undefined;
  const warnings: string[][] = [];
  const stop = pollUpgrade({
    id: "operation-fixture", now: () => time, status: () => {}, update: (o) => warnings.push(o.warnings),
    read: () => Promise.resolve(operationFixture({
      outcome: "committed", state: "committed",
      warnings: time > 0 ? ["New daemon is held in maintenance; data was not restored"] : [],
    })),
    schedule: (run) => { next = run; return setTimeout(() => {}, 0); },
  });
  await settle();
  time = 30_000;
  next?.();
  await settle();
  expect(warnings.at(-1)?.[0]).toContain("held in maintenance");
  time = 35_000;
  const last = next;
  next = undefined;
  last?.();
  await settle();
  stop();
  expect(next).toBeUndefined();
});
