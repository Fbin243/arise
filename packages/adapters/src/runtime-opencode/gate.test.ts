import { expect, test } from "bun:test";
import { ReloadGate } from "./gate.js";

const never = () => false;
const noop = () => Promise.resolve();

test("admits runs concurrently when no reload is needed", async () => {
  const gate = new ReloadGate();
  const first = await gate.enter(never, noop);
  const second = await gate.enter(never, noop);
  first();
  first();
  second();
  expect(typeof first).toBe("function");
});

test("drains active runs before reloading and holds new runs back until it finishes", async () => {
  const gate = new ReloadGate();
  const order: string[] = [];
  const active = await gate.enter(never, noop);
  let needs = true;
  const reloading = gate.enter(
    () => needs,
    async () => {
      order.push("reload");
      needs = false;
    },
  );
  const late = gate.enter(never, noop).then((release) => {
    order.push("late");
    release();
  });
  await Bun.sleep(10);
  expect(order).toEqual([]);
  order.push("finish");
  active();
  (await reloading)();
  await late;
  expect(order).toEqual(["finish", "reload", "late"]);
});

test("reloads once per entry even when the need persists, and surfaces reload failures", async () => {
  const gate = new ReloadGate();
  let reloads = 0;
  const release = await gate.enter(
    () => true,
    async () => {
      reloads += 1;
    },
  );
  release();
  expect(reloads).toBe(1);
  await expect(
    gate.enter(
      () => true,
      () => Promise.reject(new Error("reload failed")),
    ),
  ).rejects.toThrow("reload failed");
  const after = await gate.enter(never, noop);
  after();
});

test("serializes exclusive sections", async () => {
  const gate = new ReloadGate();
  const order: string[] = [];
  const slow = gate.exclusive(async () => {
    await Bun.sleep(10);
    order.push("a");
  });
  const quick = gate.exclusive(async () => void order.push("b"));
  await Promise.all([slow, quick]);
  expect(order).toEqual(["a", "b"]);
});
