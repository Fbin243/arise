import { describe, expect, test } from "bun:test";
import { findStep } from "./yaml-steps";

const raw = "description: x\nsteps:\n  - id: prep\n    uses: script\n    with: {}\n  - id: plan\n    uses: agent\n    with:\n      prompt: |\n        hello\n\n        world\n      agent: b\n  - id: last\n    uses: script\n    with: {}\n";

describe("findStep", () => {
  test("returns the block of a step including multi-line scalars", () => {
    const r = findStep(raw, "plan");
    expect(r?.line).toBe(5);
    expect(r?.text).toBe("  - id: plan\n    uses: agent\n    with:\n      prompt: |\n        hello\n\n        world\n      agent: b");
    expect(r === null ? "" : raw.slice(r.start, r.end)).toBe(r === null ? "" : r.text);
  });

  test("stops at the next sibling", () => {
    expect(findStep(raw, "prep")?.text).toBe("  - id: prep\n    uses: script\n    with: {}");
  });

  test("reads the last step to the end", () => {
    expect(findStep(raw, "last")?.text).toBe("  - id: last\n    uses: script\n    with: {}");
  });

  test("matches ids literally and returns null when absent", () => {
    expect(findStep(raw, "pl.n")).toBeNull();
    expect(findStep(raw, "nope")).toBeNull();
  });
});
