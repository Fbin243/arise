import { expect, test } from "bun:test";
import { HookState } from "./webhook-state.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

test("maintenance retains coalesced hooks and runs overdue work exactly once after resume", async () => {
  const hooks = new HookState();
  const calls: number[] = [];
  const input = { view: { body: {}, headers: {}, repo: "" }, run: async (_view: unknown, count: number) => void calls.push(count) };
  hooks.coalesce("hook", { windowSec: 0.01 }, input);
  hooks.pause();
  hooks.coalesce("hook", { windowSec: 0.01 }, input);
  await sleep(25);
  await hooks.idle();
  expect(calls).toEqual([]);
  expect(hooks.pendingCount()).toBe(1);
  hooks.resume();
  hooks.resume();
  await sleep(25);
  expect(calls).toEqual([2]);
  expect(hooks.pendingCount()).toBe(0);
  hooks.close();
});

test("a paused hook drain waits for actions already in flight without waiting for deferred timers", async () => {
  const hooks = new HookState();
  let finish: () => void = () => undefined;
  const active = new Promise<void>((resolve) => {
    finish = resolve;
  });
  hooks.track(active);
  hooks.pause();
  let settled = false;
  const idle = hooks.idle().then(() => {
    settled = true;
  });
  await sleep(15);
  expect(settled).toBe(false);
  finish();
  await idle;
  expect(settled).toBe(true);
});
