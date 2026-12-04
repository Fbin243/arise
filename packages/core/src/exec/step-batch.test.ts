import { expect, test } from "bun:test";
import { setup } from "../recovery/test-support.js";
import { PipelineSchema } from "../registry/schemas/pipeline.js";
import {
  assumeAncestors,
  beginSteps,
  isStopped,
  readySteps,
  resetSteps,
  settleBatch,
  statesOf,
  skippedByWhen,
  waitExpired,
  waitingSteps,
} from "./step-batch.js";

const YAML = [
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      agent: worker",
  "  - id: check",
  "    uses: script",
  "    needs:",
  "      - build",
  "    with:",
  "      shell: ok",
  "  - id: fix",
  "    uses: agent",
  "    needs:",
  "      - check",
  "    with:",
  "      agent: worker",
  "    when: input.given == true",
  "  - id: scout1",
  "    uses: agent",
  "    with:",
  "      agent: scout",
  "  - id: scout2",
  "    uses: agent",
  "    with:",
  "      agent: scout",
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

test("termination during settlement preserves a cancelled batch sibling", async () => {
  const t = rig();
  await t.dispatcher.idle();
  const batch = t.def.steps.filter((step) => step.id === "scout1" || step.id === "scout2");
  t.life.machine.restart(
    t.questId,
    batch.map((step) => step.id),
  );
  beginSteps(t.d, t.questId, batch);
  const notifying = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.fake.channel.send = () => {
    notifying.resolve();
    return release.promise;
  };
  const settled = settleBatch(
    t.d,
    { questId: t.questId, def: t.def },
    {
      batch,
      outs: [
        { kind: "fail", detail: "failed" },
        { kind: "success", detail: "finished" },
      ],
    },
    new Map(),
  );
  await notifying.promise;
  t.life.terminate(t.questId, "stopped by human");
  expect(statesOf(t.d, t.questId).get("scout2")).toBe("cancelled");
  release.resolve();
  expect(await settled).toBe(false);
  expect(statesOf(t.d, t.questId).get("scout2")).toBe("cancelled");
});

test("assuming ancestors settles everything a step needs", () => {
  const t = rig();
  assumeAncestors(t.d, t.questId, t.def, "fix");
  expect(statesOf(t.d, t.questId).get("build")).toBe("succeeded");
  expect(statesOf(t.d, t.questId).get("check")).toBe("succeeded");
});

test("a step whose when is false is skipped unless an input or a forced run asks for it", () => {
  const t = rig();
  const fix = t.def.steps.filter((s) => s.id === "fix");
  expect(fix[0]?.when).toBe("input.given == true");
  const plan = { inputs: new Map(), force: new Set<string>(), resumed: new Set<string>() };
  const at = { questId: t.questId, def: t.def };
  expect(skippedByWhen(t.d, at, fix, plan).map((s) => s.id)).toEqual(["fix"]);
  expect(skippedByWhen(t.d, at, fix, { ...plan, force: new Set(["fix"]) })).toEqual([]);
  expect(skippedByWhen(t.d, at, fix, { ...plan, inputs: new Map([["fix", { prompt: "p" }]]) })).toEqual([]);
  expect(
    skippedByWhen(
      t.d,
      at,
      t.def.steps.filter((s) => s.id === "build"),
      plan,
    ),
  ).toEqual([]);
});

test("when reads labels, facts, quest fields and the state and outputs of earlier steps, and reports bad expressions", () => {
  const t = rig(
    [
      "steps:",
      "  - { id: a, uses: script, with: { shell: ok } }",
      "  - { id: b, uses: script, needs: [a], when: \"labels.env == 'prod' && facts.n == 3 && steps.a.state == 'succeeded'\", with: { shell: ok } }",
      '  - { id: c, uses: script, needs: [a], when: "steps.a.outputs.score >= 2", with: { shell: ok } }',
      '  - { id: d, uses: script, needs: [a], when: "has(labels.team) && quest.fixLoops == 0", with: { shell: ok } }',
      "  - { id: e, uses: script, needs: [a], when: \"labels.missing == 'x'\", with: { shell: ok } }",
    ].join("\n"),
  );
  const plan = { inputs: new Map(), force: new Set<string>(), resumed: new Set<string>() };
  const at = { questId: t.questId, def: t.def };
  const [b, c, d, e] = ["b", "c", "d", "e"].map((id) => t.def.steps.filter((s) => s.id === id));
  t.store.labels.set(t.questId, "env", "prod");
  t.store.facts.set(t.questId, "n", 3);
  t.store.outputs.setAll(t.questId, "a", 1, { score: 5 });
  t.d.life.machine.step(t.questId, "a", { type: "assume" });
  expect(skippedByWhen(t.d, at, b ?? [], plan)).toEqual([]);
  expect(skippedByWhen(t.d, at, c ?? [], plan)).toEqual([]);
  expect(skippedByWhen(t.d, at, d ?? [], plan).map((s) => s.id)).toEqual(["d"]);
  expect(() => skippedByWhen(t.d, at, e ?? [], plan)).toThrow("step e when:");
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
  const t = rig(
    "steps:\n  - id: w\n    uses: wait\n    with:\n      triggers:\n        - when: custom.x\n          then:\n            uses: wait.resolve\n            with:\n              outcome: success\n    maxWait: 1m\n  - id: g\n    uses: approval\n",
  );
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
