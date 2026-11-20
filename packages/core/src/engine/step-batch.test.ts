import { expect, test } from "bun:test";
import { setup } from "../recovery/test-support.js";
import { PipelineSchema } from "../registry/schemas.js";
import {
  assumeAncestors,
  beginSteps,
  isStopped,
  readySteps,
  resetSteps,
  statesOf,
  untriggered,
  waitExpired,
  waitingSteps,
} from "./step-batch.js";

const YAML = [
  "steps:",
  "  - { id: build, uses: agent, with: { agent: worker } }",
  "  - { id: check, uses: script, needs: [build], with: { shell: ok } }",
  "  - { id: fix, uses: agent, needs: [check], onlyOnLoop: true, with: { agent: worker } }",
  "  - { id: scout1, uses: agent, with: { agent: scout } }",
  "  - { id: scout2, uses: agent, with: { agent: scout } }",
].join("\n");

function rig(yaml = YAML) {
  const t = setup({ pipelineYaml: yaml });
  const d = t.pipeline.engineDeps;
  const def = t.pipeline.definition(t.questId);
  return { ...t, d, def };
}

test("picks one ready step, or all ready read-only steps together", () => {
  const t = rig();
  expect(readySteps(t.d, t.questId, t.def).map((s) => s.id)).toEqual(["scout1", "scout2"]);
  const serial = rig("steps:\n  - { id: a, uses: agent, with: { agent: worker } }\n  - { id: b, uses: agent, with: { agent: worker } }\n");
  expect(readySteps(serial.d, serial.questId, serial.def).map((s) => s.id)).toEqual(["a"]);
});

test("starting steps moves them through ready to running", () => {
  const t = rig();
  const [first] = t.def.steps;
  if (first === undefined) throw new Error("no step");
  beginSteps(t.d, t.questId, [first]);
  expect(statesOf(t.d, t.questId).get("build")).toBe("running");
  resetSteps(t.d, t.questId, ["build"], "rewind");
  expect(statesOf(t.d, t.questId).get("build")).toBe("pending");
});

test("assuming ancestors settles everything a step needs", () => {
  const t = rig();
  assumeAncestors(t.d, t.questId, t.def, "fix");
  expect(statesOf(t.d, t.questId).get("build")).toBe("succeeded");
  expect(statesOf(t.d, t.questId).get("check")).toBe("succeeded");
});

test("steps that only run on a loop wait for an input or a forced run", () => {
  const t = rig();
  const fix = t.def.steps.filter((s) => s.id === "fix");
  const plan = { inputs: new Map(), force: new Set<string>(), resumed: new Set<string>() };
  expect(untriggered(t.d, { questId: t.questId, def: t.def }, fix, plan).map((s) => s.id)).toEqual(["fix"]);
  expect(untriggered(t.d, { questId: t.questId, def: t.def }, fix, { ...plan, force: new Set(["fix"]) })).toEqual([]);
  expect(untriggered(t.d, { questId: t.questId, def: t.def }, fix, { ...plan, inputs: new Map([["fix", { prompt: "p" }]]) })).toEqual([]);
});

test("a quest stops when finished, blocked for a human or paused by hand", () => {
  const t = rig();
  expect(isStopped(t.d, t.questId)).toBe(false);
  t.life.needsHuman(t.questId, "stuck");
  expect(isStopped(t.d, t.questId)).toBe(true);
  t.life.resolveHuman(t.questId);
  t.store.stepState.setPause(t.questId, { reason: "quota", step: "build", detail: "", until: null, at: 1 });
  expect(isStopped(t.d, t.questId)).toBe(false);
  t.store.stepState.setPause(t.questId, { reason: "manual", step: "build", detail: "", until: null, at: 1 });
  expect(isStopped(t.d, t.questId)).toBe(true);
});

test("finds waiting steps and expires them after maxWaitMin", async () => {
  const t = rig("steps:\n  - { id: w, uses: wait, maxWaitMin: 1, with: { until: { event: custom.x } } }\n  - { id: g, uses: approval }\n");
  t.store.stepState.setState(t.questId, "w", "waiting");
  t.store.stepState.setState(t.questId, "g", "waiting");
  expect(waitingSteps(t.d, t.questId, t.def).map((s) => s.id)).toEqual(["w"]);
  const step = t.def.steps[0];
  if (step === undefined) throw new Error("no step");
  t.store.steps.set(t.questId, "w", "wait");
  expect(waitExpired(t.d, t.questId, step)).toBe(false);
  t.store.steps.set(t.questId, "w", "running");
  await Bun.sleep(5);
  expect(waitExpired(t.d, t.questId, { ...step, maxWaitMin: 0.00001 })).toBe(true);
  expect(waitExpired(t.d, t.questId, PipelineSchema.parse({ id: "x", steps: [{ id: "s", uses: "script" }] }).steps[0] ?? step)).toBe(false);
});
