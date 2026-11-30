import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planPath, readPlan, writePlan } from "./plan.js";
import { createSim } from "./test-support.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("a plan round-trips through a private file", () => {
  const sim = createSim();
  dirs.push(sim.root);
  const path = writePlan(sim.plan);
  expect(path).toBe(planPath(sim.home, sim.plan.id));
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readPlan(path)).toEqual(sim.plan);
});

test("a plan with relative paths, a remote api base or extra fields is rejected", () => {
  const sim = createSim();
  dirs.push(sim.root);
  expect(() => writePlan({ ...sim.plan, dest: "relative/arise" })).toThrow();
  expect(() => writePlan({ ...sim.plan, apiBase: "http://evil.example:80" })).toThrow();
  expect(() => writePlan({ ...sim.plan, id: "../escape" })).toThrow();
  const dir = mkdtempSync(join(tmpdir(), "arise-plan-"));
  dirs.push(dir);
  const file = join(dir, "plan.json");
  writeFileSync(file, JSON.stringify({ ...sim.plan, extra: 1 }));
  expect(() => readPlan(file)).toThrow();
});
