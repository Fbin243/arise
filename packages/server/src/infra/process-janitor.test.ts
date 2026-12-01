import { expect, test } from "bun:test";
import type { ReconcileReport } from "@arise/sdk/process-reconcile";
import { ProcessJanitor } from "./process-janitor.js";

test("runs immediately and every fifteen minutes with single-flight and stop support", async () => {
  const reports: ReconcileReport[] = [];
  const pending = Promise.withResolvers<ReconcileReport>();
  let tick = (): void => undefined;
  let stopped = false;
  let calls = 0;
  const janitor = new ProcessJanitor(
    "/private/ledger",
    (report) => reports.push(report),
    async (root, options) => {
      expect(root).toBe("/private/ledger");
      expect(options).toEqual({ dryRun: false });
      calls++;
      return await pending.promise;
    },
    (callback, ms) => {
      expect(ms).toBe(900_000);
      tick = callback;
      return () => {
        stopped = true;
      };
    },
  );
  janitor.start();
  expect(janitor.status().running).toBe(true);
  tick();
  expect((await janitor.run(true)).error).toContain("already running");
  expect(calls).toBe(1);
  pending.resolve({ dryRun: false, actions: [] });
  await pending.promise;
  await Bun.sleep(0);
  expect(janitor.status()).toEqual({ running: false, last: { dryRun: false, actions: [] } });
  expect(reports).toEqual([{ dryRun: false, actions: [] }]);
  janitor.stop();
  expect(stopped).toBe(true);
});

test("dry runs do not replace the latest applied report or emit reports", async () => {
  const reports: ReconcileReport[] = [];
  const janitor = new ProcessJanitor(
    "/private/ledger",
    (report) => reports.push(report),
    async (_, options) => ({ ...options, actions: [] }),
  );
  expect(await janitor.run(true)).toEqual({ dryRun: true, actions: [] });
  expect(janitor.status()).toEqual({ running: false, last: undefined });
  expect(reports).toEqual([]);
  expect(await janitor.run()).toEqual({ dryRun: false, actions: [] });
  expect(reports).toHaveLength(1);
});

test("releases single-flight after a failed sweep without losing the previous report", async () => {
  let fail = false;
  const janitor = new ProcessJanitor(
    "/private/ledger",
    () => undefined,
    async (_, options) => {
      if (fail) throw new Error("unavailable");
      return { ...options, actions: [] };
    },
  );
  const previous = await janitor.run();
  fail = true;
  await expect(janitor.run()).rejects.toThrow("unavailable");
  expect(janitor.status()).toEqual({ running: false, last: previous });
  fail = false;
  expect(await janitor.run()).toEqual(previous);
});
