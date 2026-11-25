import { expect, test } from "bun:test";
import { llmCostUsd, providerOf } from "./llm-pricing.js";

test("cost is tokens times price per million", () => {
  expect(llmCostUsd(1_000_000, 500_000, { input: 3, output: 15 })).toBeCloseTo(10.5, 10);
  expect(llmCostUsd(2000, 1000, { input: 0.5, output: 1.5 })).toBeCloseTo(0.0025, 10);
});

test("cost is zero without pricing", () => {
  expect(llmCostUsd(1000, 1000, undefined)).toBe(0);
});

test("provider is the part before the first slash", () => {
  expect(providerOf("openai/gpt-4o")).toBe("openai");
  expect(providerOf("router/org/model")).toBe("router");
  expect(providerOf("bare")).toBe("bare");
});
