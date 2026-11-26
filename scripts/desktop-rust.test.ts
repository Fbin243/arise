import { describe, expect, it } from "bun:test";
import { CHECK_ENV, STEPS, runSteps } from "./desktop-rust.ts";

describe("desktop rust checks", () => {
  it("runs fmt, clippy with warnings denied and tests", () => {
    expect(STEPS.map((step) => step.slice(0, 2).join(" "))).toEqual(["cargo fmt", "cargo clippy", "cargo test"]);
    expect(STEPS[1]).toContain("warnings");
    expect(STEPS[1]).toContain("--locked");
    expect(STEPS[2]).toContain("--locked");
  });

  it("skips the sidecar requirement through the tauri config override", () => {
    expect(JSON.parse(CHECK_ENV.TAURI_CONFIG)).toEqual({ bundle: { externalBin: [] } });
  });

  it("stops at the first failing step and reports its exit code", () => {
    const steps = [
      ["sh", "-c", "exit 0"],
      ["sh", "-c", "exit 3"],
      ["sh", "-c", "exit 4"],
    ];
    expect(runSteps(steps, ".", {})).toBe(3);
    expect(runSteps([["sh", "-c", "exit 0"]], ".", {})).toBe(0);
  });
});
