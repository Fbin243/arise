import { describe, expect, test } from "bun:test";
import { findStep } from "./yaml-steps";

const raw = `description: x
steps:
  # ---- S1
  - id: prep
    kind: script

  - id: plan
    kind: agent
    prompt: |
      hello

      world
    bot: b

  # ---- S2
  - id: last
    kind: script
`;

describe("findStep", () => {
  test("returns the block of a step including multi-line scalars", () => {
    const r = findStep(raw, "plan");
    expect(r?.line).toBe(6);
    expect(r?.text).toBe("  - id: plan\n    kind: agent\n    prompt: |\n      hello\n\n      world\n    bot: b");
    expect(r === null ? "" : raw.slice(r.start, r.end)).toBe(r === null ? "" : r.text);
  });

  test("stops at the next sibling", () => {
    expect(findStep(raw, "prep")?.text).toBe("  - id: prep\n    kind: script");
  });

  test("reads the last step to the end", () => {
    expect(findStep(raw, "last")?.text).toBe("  - id: last\n    kind: script");
  });

  test("matches ids literally and returns null when absent", () => {
    expect(findStep(raw, "pl.n")).toBeNull();
    expect(findStep(raw, "nope")).toBeNull();
  });
});
