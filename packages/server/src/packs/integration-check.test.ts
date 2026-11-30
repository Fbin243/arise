import { describe, expect, test } from "bun:test";
import { integrationIssues, integrationState, requirementsOf, statesOf } from "./integration-check.js";

const states = statesOf([
  { id: "code", status: "active" },
  { id: "github", status: "disabled" },
  { id: "telegram", status: "invalid" },
]);

describe("integration requirements", () => {
  test("classifies each id as ok, disabled or missing", () => {
    expect(integrationState("code", states)).toBe("ok");
    expect(integrationState("github", states)).toBe("disabled");
    expect(integrationState("telegram", states)).toBe("disabled");
    expect(integrationState("ghost", states)).toBe("missing");
    expect(requirementsOf(["code", "ghost"], states)).toEqual([
      { id: "code", state: "ok" },
      { id: "ghost", state: "missing" },
    ]);
  });

  test("a missing integration is a problem and an inactive one is a warning", () => {
    expect(integrationIssues("a/b", ["code", "github", "ghost"], states)).toEqual({
      problems: ["pack a/b requires integration ghost, which does not exist"],
      warnings: ["pack a/b requires integration github, which is not active"],
    });
    expect(integrationIssues("a/b", ["ghost"], undefined)).toEqual({ problems: [], warnings: [] });
  });
});
