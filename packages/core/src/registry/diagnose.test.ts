import { expect, test } from "bun:test";
import { REMOVED_KEYS, dropUnknown, issueProblems, templateProblemsOf } from "./diagnose.js";
import { parseSource } from "./yaml-source.js";
import { AgentSchema } from "./schemas/agent.js";

test("unknown keys that were removed point at the YAML key", () => {
  const { source } = parseSource("p.yaml", "steps:\n  - { id: r, uses: agent, verdict: X }\n");
  const parsed = AgentSchema.safeParse({ model: "p/m", verdict: "X" });
  expect(parsed.success).toBe(false);
  if (parsed.success) return;
  const problems = issueProblems(source, parsed.error.issues);
  expect(problems.some((p) => p.message.includes("verdict") && p.message.includes(REMOVED_KEYS["verdict"] ?? ""))).toBe(true);
});

test("dropUnknown removes unrecognized keys and templateProblemsOf locates them", () => {
  const { source } = parseSource("c.yaml", "schedule: '{{ hour }}'\n");
  expect(templateProblemsOf(source, { schedule: "{{ hour }}" })[0]?.path).toBe("schedule");
  const parsed = AgentSchema.safeParse({ model: "p/m", extra: 1 });
  expect(parsed.success).toBe(false);
  if (parsed.success) return;
  const next = dropUnknown({ model: "p/m", extra: 1 }, parsed.error.issues);
  expect(next.dropped).toEqual(["extra"]);
  expect(next.value).toEqual({ model: "p/m" });
});
