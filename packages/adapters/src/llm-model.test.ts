import { expect, test } from "bun:test";
import { resolveLlmModel } from "./llm-model.js";

test("rejects an unconfigured provider and a missing env key", () => {
  expect(() => resolveLlmModel("openai/gpt-4o", {}, () => undefined)).toThrow("not configured");
  expect(() => resolveLlmModel("openai/gpt-4o", { openai: { apiKey: "OPENAI_API_KEY" } }, () => undefined)).toThrow(
    "missing env OPENAI_API_KEY",
  );
  expect(() => resolveLlmModel("gpt-4o", { openai: { apiKey: "K" } }, () => "x")).toThrow("provider/model");
});

test("builds an openai-compatible model when the provider is configured", () => {
  const model = resolveLlmModel("openai/gpt-4o", { openai: { baseURL: "http://127.0.0.1:9/v1", apiKey: "OPENAI_API_KEY" } }, (name) =>
    name === "OPENAI_API_KEY" ? "sk-test" : undefined,
  );
  expect(model).toBeDefined();
});
