import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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

test("plan installation, candidate, backup and file paths are bound to the same operation", () => {
  const sim = createSim();
  dirs.push(sim.root);
  for (const plan of [
    { ...sim.plan, candidate: sim.plan.dest },
    { ...sim.plan, candidate: join(sim.root, "arise") },
    { ...sim.plan, oldCopy: sim.plan.dest },
    { ...sim.plan, dest: `${sim.root}/bin/../bin/arise` },
    { ...sim.plan, id: "other-operation" },
  ])
    expect(() => writePlan(plan)).toThrow();
  const path = writePlan(sim.plan);
  const copied = join(sim.root, "plan.json");
  writeFileSync(copied, JSON.stringify(sim.plan));
  expect(() => readPlan(copied)).toThrow("bound");
  expect(readPlan(path)).toEqual(sim.plan);
});

test("a preexisting atomic-plan temporary symlink is rejected without overwriting its target", () => {
  const sim = createSim();
  dirs.push(sim.root);
  const marker = join(sim.root, "marker");
  writeFileSync(marker, "keep");
  symlinkSync(marker, `${planPath(sim.home, sim.plan.id)}.tmp-${String(process.pid)}`);
  expect(() => writePlan(sim.plan)).toThrow("symlink");
  expect(readFileSync(marker, "utf8")).toBe("keep");
  const temp = `${planPath(sim.home, sim.plan.id)}.tmp-${String(process.pid)}`;
  rmSync(temp);
  writeFileSync(temp, "preexisting");
  expect(() => writePlan(sim.plan)).toThrow("already exists");
  expect(readFileSync(temp, "utf8")).toBe("preexisting");
});
