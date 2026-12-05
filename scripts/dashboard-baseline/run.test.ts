import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { run } from "./run";

test("checks the published per-file measurements, manifests, inventories, comparison and decision", async () => {
  const dir = resolve(import.meta.dir, "../../docs/insights/dashboard-entry-baseline");
  await expect(run(["check", dir, resolve(dir, "decision.json")])).resolves.toBeUndefined();
});

test("requires an explicit new output directory or a report to check", async () => {
  await expect(run(["build"])).rejects.toThrow("Usage:");
  await expect(run(["check", "results"])).rejects.toThrow("Usage:");
});
