import { describe, expect, it } from "bun:test";
import { bytesToMb, checkBudgets, overrideBudgets, parseRssKb, readBudgets } from "./binary-metrics.ts";

const budgets = { startupMs: 2000, rssMb: 250, binaryMb: 120 };

describe("binary metrics", () => {
  it("passes when every metric is within budget", () => {
    expect(checkBudgets({ startupMs: 700, rssMb: 150, binaryMb: 90 }, budgets)).toEqual([]);
    expect(checkBudgets({ startupMs: 2000, rssMb: 250, binaryMb: 120 }, budgets)).toEqual([]);
  });

  it("names each exceeded budget", () => {
    const problems = checkBudgets({ startupMs: 2500, rssMb: 300, binaryMb: 121 }, budgets);
    expect(problems).toEqual([
      "startup 2500.0ms exceeds the budget of 2000ms",
      "rss 300.0MB exceeds the budget of 250MB",
      "binary size 121.0MB exceeds the budget of 120MB",
    ]);
  });

  it("parses ps output and byte counts", () => {
    expect(parseRssKb(" 153600\n")).toBe(153600);
    expect(() => parseRssKb("")).toThrow("cannot parse rss");
    expect(bytesToMb(2 * 1024 * 1024)).toBe(2);
  });

  it("overrides single budgets", () => {
    expect(overrideBudgets(budgets, {})).toEqual(budgets);
    expect(overrideBudgets(budgets, { startupMs: "4000" })).toEqual({ ...budgets, startupMs: 4000 });
    expect(() => overrideBudgets(budgets, { rssMb: "abc" })).toThrow("rssMb must be a positive number");
    expect(() => overrideBudgets(budgets, { binaryMb: "0" })).toThrow("binaryMb must be a positive number");
  });

  it("reads the committed budget file", () => {
    expect(readBudgets('{"startupMs":1,"rssMb":2,"binaryMb":3}')).toEqual({ startupMs: 1, rssMb: 2, binaryMb: 3 });
    expect(() => readBudgets('{"startupMs":1}')).toThrow("budget rssMb must be a number");
    expect(() => readBudgets("null")).toThrow("must be an object");
  });
});
