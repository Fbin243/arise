import { expect, test } from "bun:test";
import { setup } from "../recovery/test-support.js";
import { LAST_EVENT_MARK, holdsFor, stepExprContext } from "./step-expr.js";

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

test("exposes the event that last resolved a wait and an empty event before any", () => {
  const t = setup({ pipelineYaml: "steps:\n  - { id: a, uses: script, with: { shell: ok } }\n" });
  const d = t.pipeline.engineDeps;
  const at = { d, questId: t.questId, stepId: "a" };
  expect(holdsFor(at, "eventName == '' && !has(event.state)", "when")).toBe(true);
  t.store.stepState.setMark(t.questId, "@quest", LAST_EVENT_MARK, { name: "custom.ci", payload: { state: "red" } });
  expect(holdsFor(at, "eventName == 'custom.ci' && event.state == 'red'", "when")).toBe(true);
  expect(holdsFor(at, "event.state == 'green'", "when")).toBe(false);
  expect(holdsFor(at, "eventSource == '' && eventKey == null", "when")).toBe(true);
  t.store.stepState.setMark(t.questId, "@quest", LAST_EVENT_MARK, {
    name: "custom.ready",
    source: "watch:test",
    key: "k",
    payload: { name: "payload-name", source: "payload-source", key: "payload-key" },
  });
  expect(holdsFor(at, "eventSource == 'watch:test' && eventKey == 'k' && event.name == 'payload-name'", "when")).toBe(true);
  expect(holdsFor(at, "event.source == 'payload-source' && event.key == 'payload-key'", "when")).toBe(true);
  t.store.stepState.setMark(t.questId, "@quest", LAST_EVENT_MARK, { payload: null, source: 3, key: false });
  expect(holdsFor(at, "eventName == '' && eventSource == '' && eventKey == null", "when")).toBe(true);
});
