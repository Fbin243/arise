import { expect, test } from "bun:test";
import { outcome } from "@arise/sdk/plugin";
import { stepError } from "../fsm/errors.js";
import { setup } from "../recovery/test-support.js";
import { hasCompensation, runCompensation } from "./compensate.js";

const PIPELINE = [
  "steps:",
  "  - { id: a, uses: channel.send, with: { message: x } }",
  "on:",
  "  cancel:",
  "    - { id: one, uses: channel.send }",
  "    - { id: two, uses: channel.send }",
  "    - { id: three, uses: channel.send }",
].join("\n");

test("runs each compensation step once, records failures and carries on", async () => {
  const t = setup({ pipelineYaml: PIPELINE });
  await t.dispatcher.idle();
  const d = t.pipeline.engineDeps;
  const def = t.pipeline.definition(t.questId);
  expect(hasCompensation(def)).toBe(true);
  const seen: string[] = [];
  const exec = async (step: { id: string }) => {
    seen.push(step.id);
    if (step.id === "two") return { kind: "error", error: stepError("fatal", "boom") } as const;
    if (step.id === "three") throw new Error("exploded");
    return outcome("success", "fine");
  };
  await runCompensation(d, { questId: t.questId, def }, exec);
  expect(seen).toEqual(["one", "two", "three"]);
  expect(t.store.stepState.state(t.questId, "one")).toBe("succeeded");
  expect(t.store.stepState.state(t.questId, "two")).toBe("failed");
  expect(t.store.stepState.state(t.questId, "three")).toBe("failed");
  expect(t.kinds().filter((kind) => kind === "compensation")).toHaveLength(3);
  expect(t.store.questEvents.list(t.questId).find((e) => e.detail.startsWith("three"))?.detail).toBe("three: failed: exploded");
  await runCompensation(d, { questId: t.questId, def }, exec);
  expect(seen).toHaveLength(3);
});

test("a pipeline without on.cancel has nothing to compensate", async () => {
  const t = setup({ pipelineYaml: "steps:\n  - { id: a, uses: channel.send }\n" });
  expect(hasCompensation(t.pipeline.definition(t.questId))).toBe(false);
  expect(t.pipeline.compensates(t.questId)).toBe(false);
});
