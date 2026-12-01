import { expect, test } from "bun:test";
import { withFixtureCleanup } from "./fixture-cleanup.ts";

test("a plain finally rejection masks the primary assertion error", async () => {
  const primary = new Error("primary assertion");
  const cleanup = new Error("cleanup timeout");
  const run = async () => {
    try {
      await Promise.reject(primary);
    } finally {
      await Promise.reject(cleanup);
    }
  };
  await expect(run()).rejects.toBe(cleanup);
});

test("fixture cleanup retains both errors and the primary cause", async () => {
  const primary = new Error("primary assertion");
  const cleanup = new Error("cleanup timeout");
  await expect(
    withFixtureCleanup(
      () => Promise.reject(primary),
      () => Promise.reject(cleanup),
    ),
  ).rejects.toMatchObject({ errors: [primary, cleanup], cause: primary });
});

test("fixture cleanup preserves individual errors, success values and cleanup execution", async () => {
  const primary = new Error("primary assertion");
  const cleanup = new Error("cleanup timeout");
  let cleaned = 0;
  const finish = () => {
    cleaned++;
    return Promise.resolve();
  };
  await expect(withFixtureCleanup(() => Promise.reject(primary), finish)).rejects.toBe(primary);
  await expect(
    withFixtureCleanup(
      () => Promise.resolve("ok"),
      () => Promise.reject(cleanup),
    ),
  ).rejects.toBe(cleanup);
  expect(await withFixtureCleanup(() => Promise.resolve("ok"), finish)).toBe("ok");
  expect(cleaned).toBe(2);
});

test("an undefined primary rejection is retained when cleanup also fails", async () => {
  const cleanup = new Error("cleanup timeout");
  await expect(
    withFixtureCleanup(
      () => Promise.reject(undefined),
      () => Promise.reject(cleanup),
    ),
  ).rejects.toMatchObject({ errors: [undefined, cleanup], cause: undefined });
});
