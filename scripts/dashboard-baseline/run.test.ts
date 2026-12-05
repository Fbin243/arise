import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { readRun, run } from "./run";

const dir = resolve(import.meta.dir, "../../docs/insights/dashboard-entry-baseline");

test("checks the published per-file measurements, manifests, inventories, comparison and decision", async () => {
  await expect(run(["check", dir, resolve(dir, "decision.json")])).resolves.toBeUndefined();
});

test.each(["a", "b"])("build %s keeps the shared YAML parser in initial JS despite Config's dynamic edge", async (build) => {
  const { inventory, measurement } = await readRun(resolve(dir, build));
  const parser = "<tree>/node_modules/.bun/yaml@2.9.1/node_modules/yaml/browser/index.js";
  const source = (name: string) => inventory.sources.find(({ id }) => id === `<tree>/packages/dashboard/src/${name}`);
  expect(source("editor-validation.ts")?.dynamicImports).toContain(parser);
  expect(source("log-format.ts")?.imports).toContain(parser);
  expect(source("yaml-steps.ts")?.imports).toContain(parser);
  const chunks = inventory.chunks.filter(({ modules }) => modules.some(([id]) => id === parser));
  expect(chunks.map(({ file }) => file)).toEqual(measurement.initial.files);
});

test("requires an explicit new output directory or a report to check", async () => {
  await expect(run(["build"])).rejects.toThrow("Usage:");
  await expect(run(["check", "results"])).rejects.toThrow("Usage:");
});
