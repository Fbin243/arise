import { describe, expect, it } from "bun:test";
import { checkBudget } from "./budget.js";
import { parseConfig } from "./config.js";

describe("checkBudget", () => {
  const l = parseConfig("").limits;
  const s = { questCostUsd: 0, dayCostUsd: 0, questMinutes: 0, fixLoops: 0, stopFilePresent: false };
  it("ok", () => expect(checkBudget(s, l).ok).toBe(true));
  it("stop file", () => expect(checkBudget({ ...s, stopFilePresent: true }, l).ok).toBe(false));
  it("daily cap", () => expect(checkBudget({ ...s, dayCostUsd: 20 }, l).ok).toBe(false));
});

describe("checkBudget limits", () => {
  const l = parseConfig("").limits;
  const s = { questCostUsd: 0, dayCostUsd: 0, questMinutes: 0, fixLoops: 0, stopFilePresent: false };
  it("caps quest cost, time and fix loops", () => {
    expect(checkBudget({ ...s, questCostUsd: 5 }, l)).toEqual({ ok: false, reason: "quest cost cap reached" });
    expect(checkBudget({ ...s, questMinutes: 60 }, l)).toEqual({ ok: false, reason: "quest time limit reached" });
    expect(checkBudget({ ...s, fixLoops: 4 }, l)).toEqual({ ok: false, reason: "fix loop limit exceeded" });
  });
});
