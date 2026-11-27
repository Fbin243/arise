import { expect, test } from "bun:test";
import { frameBatch } from "./frame-batch";

test("bursts schedule one frame, retain order and flush pending input before stopping", () => {
  let scheduled: (() => void) | undefined;
  let requests = 0;
  let cancellations = 0;
  const batches: number[][] = [];
  const batch = frameBatch<number>((values) => batches.push(values), {
    request: (callback) => { requests += 1; scheduled = callback; return 1; },
    cancel: () => { cancellations += 1; scheduled = undefined; },
  }, 1000);
  for (let index = 0; index < 2000; index++) batch.push(index);
  expect(requests).toBe(1);
  expect(batches).toHaveLength(0);
  scheduled?.();
  expect(batches[0]).toHaveLength(1000);
  expect(batches[0]?.[0]).toBe(1000);
  expect(batches[0]?.at(-1)).toBe(1999);
  batch.push(2000);
  batch.flush();
  expect(batches[1]).toEqual([2000]);
  expect(cancellations).toBe(1);
  batch.push(2001);
  batch.cancel();
  expect(batches).toHaveLength(2);
  expect(cancellations).toBe(2);
});
