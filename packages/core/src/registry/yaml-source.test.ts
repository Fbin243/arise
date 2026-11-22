import { expect, test } from "bun:test";
import { formatProblem, locate, misplacedTemplates, parseSource, pathText, problemAt } from "./yaml-source.js";

test("parses YAML with line numbers and locates keys", () => {
  const { source, problems } = parseSource("x.yaml", "name: a\nwhen: 'event.n == 1'\n");
  expect(problems).toEqual([]);
  expect(source.value).toEqual({ name: "a", when: "event.n == 1" });
  expect(locate(source, ["when"])).toEqual({ line: 2, col: 1 });
  expect(formatProblem(problemAt(source, ["when"], "bad"))).toBe("x.yaml:2:1: when bad");
  expect(pathText(["steps", 0, "with"])).toBe("steps[0].with");
});

test("reports YAML syntax errors with a position", () => {
  const { problems } = parseSource("bad.yaml", "a: [\n");
  expect(problems[0]?.file).toBe("bad.yaml");
  expect(problems[0]?.line).toBeGreaterThan(0);
  expect(problems[0]?.message.length).toBeGreaterThan(0);
});

test("finds templates outside the allow-list", () => {
  expect(misplacedTemplates({ description: "ok {{ x }}", with: { prompt: "{{ quest.title }}" } })).toEqual([]);
  expect(misplacedTemplates({ schedule: "0 {{ hour }} * * *" })[0]?.path).toEqual(["schedule"]);
});
