import { expect, test } from "bun:test";
import { Report } from "./report.js";
import { StepSchema } from "./schemas.js";
import { checkAction, checkRecovery, eventKnown, strings, templated } from "./validate-steps.js";

const step = (over: Record<string, unknown>) => StepSchema.parse({ id: "s", uses: "script", ...over });

function problemsOf(run: (rep: Report) => void): string[] {
  const problems: string[] = [];
  run(new Report("step s", problems));
  return problems;
}

test("recovery fields only apply to the steps that understand them", () => {
  expect(problemsOf((rep) => checkRecovery(rep, step({ uses: "approval", maxWaitMin: 5 })))[0]).toContain("remindMin");
  expect(problemsOf((rep) => checkRecovery(rep, step({ remindMin: 5 })))[0]).toContain("only applies to approval");
  expect(problemsOf((rep) => checkRecovery(rep, step({ uses: "agent", maxWaitMin: 5 })))[0]).toContain("wait and script");
  expect(problemsOf((rep) => checkRecovery(rep, step({ maxWaitMin: 5 })))).toEqual([]);
});

test("core action options are validated when no module set is given", () => {
  const bad = problemsOf((rep) => checkAction(rep, step({ uses: "agent", with: { prompt: "x" } }), undefined));
  expect(bad.join()).toContain("with agent");
  expect(problemsOf((rep) => checkAction(rep, step({ uses: "agent", with: { agent: "a" } }), undefined))).toEqual([]);
  expect(problemsOf((rep) => checkAction(rep, step({ uses: "pipeline.call" }), undefined))[0]).toContain("nested sub-pipelines");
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
