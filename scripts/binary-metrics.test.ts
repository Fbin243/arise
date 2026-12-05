import { describe, expect, it, mock } from "bun:test";
import {
  bytesToMb,
  checkBudgets,
  checkSmokeBudgets,
  overrideBudgets,
  parseMacFootprintBytes,
  parseRssKb,
  readBudgets,
} from "./binary-metrics.ts";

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
      "idle memory 300.0MB exceeds the budget of 250MB",
      "binary size 121.0MB exceeds the budget of 120MB",
    ]);
  });

  it("parses ps output and byte counts", () => {
    expect(parseRssKb(" 153600\n")).toBe(153600);
    expect(() => parseRssKb("")).toThrow("cannot parse rss");
    expect(bytesToMb(2 * 1024 * 1024)).toBe(2);
  });

  it("uses the current macOS physical footprint rather than the peak or region summary", () => {
    const output = [
      "arise [16915]: 64-bit    Footprint: 122340336 B (16384 bytes per page)",
      "Auxiliary data:",
      "    phys_footprint_peak: 149210096 B",
      "    phys_footprint: 122373104 B",
    ].join("\n");
    const footprintMb = bytesToMb(parseMacFootprintBytes(output));
    expect(footprintMb).toBeCloseTo(116.7, 1);
    expect(checkBudgets({ startupMs: 100, rssMb: footprintMb, binaryMb: 98.7 }, budgets)).toEqual([]);
    expect(() => parseMacFootprintBytes("    phys_footprint_peak: 149210096 B")).toThrow("cannot parse");
    expect(() => parseMacFootprintBytes("    phys_footprint: 122.4 MB")).toThrow("cannot parse");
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

describe("startup budget confirmation", () => {
  const ciBudgets = { ...budgets, startupMs: 5000 };
  const normal = { startupMs: 2685, rssMb: 99.2, binaryMb: 89.9 };
  const slow = { ...normal, startupMs: 5100.4 };
  const startupProblem = "startup 5100.4ms exceeds the budget of 5000ms";

  it("accepts the observed slow macOS sample only after two in-budget starts", async () => {
    const measure = mock(async () => normal).mockResolvedValueOnce(slow);
    expect(await checkSmokeBudgets(measure, ciBudgets, true)).toEqual([]);
    expect(measure).toHaveBeenCalledTimes(3);
  });

  it("rejects a repeated slow start even after an in-budget confirmation", async () => {
    const measure = mock(async () => slow)
      .mockResolvedValueOnce(slow)
      .mockResolvedValueOnce(normal);
    expect(await checkSmokeBudgets(measure, ciBudgets, true)).toEqual([startupProblem]);
    expect(measure).toHaveBeenCalledTimes(3);
  });

  it("takes one sample when confirmation is off or the first start is in budget", async () => {
    const strict = mock(async () => slow);
    expect(await checkSmokeBudgets(strict, ciBudgets, false)).toEqual([startupProblem]);
    expect(strict).toHaveBeenCalledTimes(1);
    const passing = mock(async () => normal);
    expect(await checkSmokeBudgets(passing, ciBudgets, true)).toEqual([]);
    expect(passing).toHaveBeenCalledTimes(1);
  });

  it("does not retry size or memory failures even when startup was also slow", async () => {
    const measure = mock(async () => ({ ...slow, rssMb: 300, binaryMb: 121 }));
    expect(await checkSmokeBudgets(measure, ciBudgets, true)).toEqual([
      startupProblem,
      "idle memory 300.0MB exceeds the budget of 250MB",
      "binary size 121.0MB exceeds the budget of 120MB",
    ]);
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it("stops confirmation if a later sample exceeds the memory budget", async () => {
    const measure = mock(async () => ({ ...normal, rssMb: 300 })).mockResolvedValueOnce(slow);
    expect(await checkSmokeBudgets(measure, ciBudgets, true)).toEqual(["idle memory 300.0MB exceeds the budget of 250MB"]);
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it("does not retry a failed health or functional check", async () => {
    const measure = mock(async () => {
      throw new Error("dashboard index was not served");
    });
    await expect(checkSmokeBudgets(measure, ciBudgets, true)).rejects.toThrow("dashboard index was not served");
    expect(measure).toHaveBeenCalledTimes(1);
  });
});
