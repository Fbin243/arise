import { expect, test } from "bun:test";
import { Report } from "./report.js";
import { StepSchema } from "./schemas/pipeline.js";
import { checkAction, checkRecovery, eventKnown, strings, templated } from "./validate-steps.js";
import { ActionRegistry } from "../actions/registry.js";

const step = (over: Record<string, unknown>) => StepSchema.parse({ id: "s", uses: "script", ...over });

function problemsOf(run: (rep: Report) => void): string[] {
  const problems: string[] = [];
  run(new Report("step s", problems));
  return problems;
}

test("recovery fields only apply to the steps that understand them", () => {
  expect(problemsOf((rep) => checkRecovery(rep, step({ uses: "approval", maxWait: "5m" })))[0]).toContain("remindMin");
  expect(problemsOf((rep) => checkRecovery(rep, step({ remind: "5m" })))[0]).toContain("only applies to approval");
  expect(problemsOf((rep) => checkRecovery(rep, step({ uses: "agent", maxWait: "5m" })))[0]).toContain(
    "wait, script, pipeline.call and map",
  );
  expect(problemsOf((rep) => checkRecovery(rep, step({ maxWait: "5m" })))).toEqual([]);
  expect(problemsOf((rep) => checkRecovery(rep, step({ uses: "pipeline.call", maxWait: "5m" })))).toEqual([]);
  expect(problemsOf((rep) => checkRecovery(rep, step({ uses: "event.emit", map: { over: "facts.l" }, maxWait: "5m" })))).toEqual([]);
});

test("core action options are validated when no module set is given", () => {
  const bad = problemsOf((rep) => checkAction(rep, step({ uses: "agent", with: { prompt: "x" } }), undefined));
  expect(bad.join()).toContain("with agent");
  expect(problemsOf((rep) => checkAction(rep, step({ uses: "agent", with: { agent: "a" } }), undefined))).toEqual([]);
  expect(problemsOf((rep) => checkAction(rep, step({ uses: "pipeline.call" }), undefined)).join()).toContain("with pipeline");
  expect(problemsOf((rep) => checkAction(rep, step({ uses: "pipeline.call", with: { pipeline: "child" } }), undefined))).toEqual([]);
});

test("templates never bypass unknown keys, required fields or invalid literals", () => {
  const kinds = new ActionRegistry().sets();
  for (const registry of [undefined, kinds]) {
    const check = (options: Record<string, unknown>) =>
      problemsOf((rep) => checkAction(rep, step({ uses: "agent", with: options }), registry));
    expect(check({ agent: "worker", prompt: "{{ quest.prompt }}", typo: true }).join()).toContain("typo");
    expect(check({ prompt: "{{ quest.prompt }}" }).join()).toContain("agent");
    expect(check({ agent: false, prompt: "{{ quest.prompt }}" }).join()).toContain("agent");
    expect(check({ agent: "worker", prompt: "{{ quest.prompt }}" })).toEqual([]);
  }
});

test("helpers recognise templates, string lists and known event namespaces", () => {
  expect(templated({ a: "{{x}}" })).toBe(true);
  expect(templated({ a: "x" })).toBe(false);
  expect(strings(["a", 1, "b"])).toEqual(["a", "b"]);
  expect(strings("a")).toEqual([]);
  const kinds = {
    actions: new Set<string>(),
    watchers: new Set<string>(),
    events: new Set(["gh.pr"]),
    providers: new Set<string>(),
    explain: () => "",
    actionOptions: () => [],
    watcherOptions: () => [],
  };
  expect(eventKnown("gh.pr", kinds)).toBe(true);
  expect(eventKnown("quest.done", kinds)).toBe(true);
  expect(eventKnown("custom.x", kinds)).toBe(true);
  expect(eventKnown("other.x", kinds)).toBe(false);
});
