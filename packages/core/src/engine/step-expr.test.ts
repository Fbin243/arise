import { expect, test } from "bun:test";
import { setup } from "../recovery/test-support.js";
import { holdsFor, stepExprContext } from "./step-expr.js";

test("builds a boolean context from quest, facts, labels and steps", () => {
  const t = setup({ pipelineYaml: "steps:\n  - { id: a, uses: script, with: { shell: ok } }\n" });
  const d = t.pipeline.engineDeps;
  t.store.labels.set(t.questId, "env", "prod");
  t.store.facts.set(t.questId, "n", 3);
  t.life.machine.step(t.questId, "a", { type: "assume" });
  t.store.outputs.setAll(t.questId, "a", 1, { score: 2 });
  const ctx = stepExprContext({ d, questId: t.questId, stepId: "a" });
  expect(holdsFor({ d, questId: t.questId, stepId: "a" }, "labels.env == 'prod' && facts.n == 3", "when")).toBe(true);
  expect((ctx["steps"] as { a: { state: string } }).a.state).toBe("succeeded");
  expect(() => holdsFor({ d, questId: t.questId, stepId: "a" }, "facts.n + 1 == 4", "when")).toThrow("when");
});
