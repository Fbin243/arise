import { expect, test } from "bun:test";
import { checkDoc, checkEntry } from "./check.js";
import { AgentSchema } from "./schemas/agent.js";
import { parseSource } from "./yaml-source.js";

function at(text: string) {
  return { source: parseSource("a.yaml", text).source, mode: "strict" as const };
}

test("strict mode rejects unknown keys and keeps a valid agent", () => {
  const ok = checkDoc(AgentSchema, { model: "p/m" }, at("model: p/m\n"));
  expect(ok.ok).toBe(true);
  const bad = checkDoc(AgentSchema, { model: "p/m", extra: true }, at("model: p/m\nextra: true\n"));
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.problems[0]?.message).toContain("extra");
});

test("legacy mode drops unknown keys with a note", () => {
  const checked = checkEntry("agents", { model: "p/m", extra: 1 }, "a", {
    source: parseSource("a.yaml", "model: p/m\n").source,
    mode: "legacy",
  });
  expect(checked.ok).toBe(true);
  if (checked.ok) expect(checked.notes.join()).toContain("extra");
});
