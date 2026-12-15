import { expect, test } from "bun:test";
import { modelOptions, selectModel, splitModel, variantOptions } from "./model-selection";

const models = [
  { ref: "claude-agent/sonnet", provider: "claude-agent", name: "Sonnet", variants: ["low", "medium", "high"] },
  { ref: "anthropic/deep/model", provider: "anthropic", name: "API model", variants: ["high"] },
  { ref: "p/plain", provider: "p", name: "Plain" },
];

test("separates model and variant without truncating nested model IDs", () => {
  expect(splitModel("anthropic/deep/model#medium")).toEqual({ model: "anthropic/deep/model", variant: "medium" });
  expect(splitModel("claude-agent/sonnet")).toEqual({ model: "claude-agent/sonnet", variant: "" });
  expect(splitModel("")).toEqual({ model: "", variant: "" });
});

test("options use model names and exact runtime provider references", () => {
  expect(modelOptions(models)).toEqual([
    { value: "claude-agent/sonnet", label: "Sonnet · claude-agent", group: "Anthropic" },
    { value: "anthropic/deep/model", label: "API model", group: "Anthropic" },
    { value: "p/plain", label: "Plain", group: "p" },
  ]);
});

test("variants are runtime-specific and retain an unavailable saved value", () => {
  expect(variantOptions(["medium", "high", "medium"], "low")).toEqual([
    { value: "", label: "Default variant" },
    { value: "medium", label: "medium" },
    { value: "high", label: "high" },
    { value: "low", label: "low (unavailable)" },
  ]);
  expect(variantOptions([], "")).toEqual([{ value: "", label: "Default variant" }]);
  expect(variantOptions(["high"], "high")).toHaveLength(2);
});

test("switching models preserves only supported variants and permits inheriting the default", () => {
  expect(selectModel("claude-agent/sonnet", "medium", models)).toBe("claude-agent/sonnet#medium");
  expect(selectModel("anthropic/deep/model", "medium", models)).toBe("anthropic/deep/model");
  expect(selectModel("p/plain", "high", models)).toBe("p/plain");
  expect(selectModel("", "high", models)).toBe("");
  expect(selectModel("claude-agent/sonnet", "", models)).toBe("claude-agent/sonnet");
});

test("large model catalogs retain all searchable options and group ordering", () => {
  const catalog = Array.from({ length: 10_000 }, (_, index) => ({ ref: `p/model-${index}`, provider: "p", name: `Model ${index}` }));
  const options = modelOptions(catalog);
  expect(options).toHaveLength(10_000);
  expect(options[9999]).toEqual({ value: "p/model-9999", label: "Model 9999", group: "p" });
});
