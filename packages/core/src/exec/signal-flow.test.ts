import { expect, test } from "bun:test";
import type { ContinuePlan } from "../recovery/continue.js";
import { setup } from "../recovery/test-support.js";
import { applySignal } from "./signal-flow.js";

const YAML = [
  "steps:",
  "  - { id: build, uses: agent, with: { agent: worker } }",
  "  - { id: gate, uses: approval, needs: [build], on: { revise: { goto: build, maxLoops: 2 } } }",
].join("\n");

async function rig() {
  const t = setup({ pipelineYaml: YAML });
  await t.dispatcher.idle();
  t.reopen();
  const d = t.pipeline.engineDeps;
  const def = t.pipeline.definition(t.questId);
  const step = def.steps.find((s) => s.id === "gate");
  if (step === undefined) throw new Error("no gate");
  t.store.stepState.setState(t.questId, "build", "succeeded");
  t.store.stepState.setState(t.questId, "gate", "waiting");
  const plans: ContinuePlan[] = [];
  const loop = async (plan: ContinuePlan) => void plans.push(plan);
  const apply = (res: Parameters<typeof applySignal>[2]) => applySignal(d, { questId: t.questId, def, step }, res, loop);
  return { ...t, apply, plans };
}

test("a rerun signal marks the step decided and asks the dispatcher to run again", async () => {
  const t = await rig();
  expect(await t.apply({ handled: true, rerun: true, detail: "again" })).toEqual({ ok: true, rerun: true });
  expect(t.plans).toEqual([]);
});

test("a success signal settles the step, records the event and continues the loop", async () => {
  const t = await rig();
  expect(await t.apply({ handled: true, status: "success", detail: "approved", event: { kind: "approved", detail: "by human" } })).toEqual({
    ok: true,
    rerun: false,
  });
  expect(t.life.machine.state(t.questId, "gate")).toBe("succeeded");
  expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "approved")).toBe(true);
  expect(t.plans).toHaveLength(1);
});

test("a fail signal ends the step without continuing", async () => {
  const t = await rig();
  await t.apply({ handled: true, status: "fail", detail: "no" });
  expect(t.life.machine.state(t.questId, "gate")).toBe("failed");
  expect(t.plans).toEqual([]);
});

test("a revise signal follows the step's revise rule and continues with its input", async () => {
  const t = await rig();
  await t.apply({ handled: true, status: "revise", detail: "tweak" });
  expect(t.plans).toHaveLength(1);
  expect(t.plans[0]?.inputs.get("build")?.prompt).toBe("tweak");
});

test("a signal resolves a blocked quest first", async () => {
  const t = await rig();
  t.life.needsHuman(t.questId, "needs you");
  await t.apply({ handled: true, status: "success" });
  expect(t.store.quests.must(t.questId).needs_human).toBe(0);
});
