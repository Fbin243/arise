import { describe, expect, test } from "bun:test";
import { setup } from "../app/test-support.js";
import { type PackFact, collectPackFacts, packFindings } from "./compatibility.js";

function fact(over: Partial<PackFact> = {}): PackFact {
  return { scope: "user", id: "acme/kit", version: "1.0.0", tier: "user", enabled: true, invalid: false, arise: "^1.0.0", ...over };
}

describe("packFindings", () => {
  test("compares against the target API version, not the product version", () => {
    expect(packFindings([fact({ arise: ">=1.0.0 <2.0.0" })], 1)).toEqual([]);
    expect(packFindings([fact({ arise: "^1.4.0" })], 1)).toHaveLength(1);
    expect(packFindings([fact({ arise: "^2.0.0" })], 2)).toEqual([]);
  });

  test("an active incompatible pack blocks, a disabled or invalid one warns", () => {
    const findings = packFindings(
      [
        fact({ id: "a/active", arise: "^2.0.0" }),
        fact({ id: "b/disabled", arise: "^2.0.0", enabled: false }),
        fact({ id: "c/invalid", arise: "^2.0.0", invalid: true }),
      ],
      1,
    );
    expect(findings.map((finding) => [finding.id, finding.effect])).toEqual([
      ["a/active", "blocker"],
      ["b/disabled", "warning"],
      ["c/invalid", "warning"],
    ]);
    expect(findings[1]?.message).toContain("is disabled");
    expect(findings[2]?.message).toContain("is invalid");
  });

  test("bundled packs ship with the candidate and are not preflighted here", () => {
    expect(packFindings([fact({ tier: "builtin", arise: "^9.0.0" })], 1)).toEqual([]);
  });

  test("project scopes are reported with their name", () => {
    const [finding] = packFindings([fact({ scope: "project web", tier: "project", arise: "^3.0.0" })], 1);
    expect(finding?.scope).toBe("project web");
  });
});

describe("collectPackFacts", () => {
  test("reads the user and registered project packs without duplicates", () => {
    const { engine } = setup();
    const facts = collectPackFacts(engine);
    const keys = facts.map((entry) => `${entry.tier}:${entry.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(facts.every((entry) => entry.arise.length > 0)).toBe(true);
    engine.close();
  });
});
