import { expect, test } from "bun:test";
import { resolveLlmModel } from "./llm-model.js";

test("rejects an unconfigured provider and a missing env key", async () => {
  await expect(resolveLlmModel("openai/gpt-4o", {}, () => undefined)).rejects.toThrow("not configured");
  await expect(resolveLlmModel("openai/gpt-4o", { openai: { apiKey: "OPENAI_API_KEY" } }, () => undefined)).rejects.toThrow(
    "missing env OPENAI_API_KEY",
  );
  await expect(resolveLlmModel("gpt-4o", { openai: { apiKey: "K" } }, () => "x")).rejects.toThrow("provider/model");
});

test("builds an openai-compatible model when the provider is configured", async () => {
  const model = await resolveLlmModel(
    "openai/gpt-4o",
    { openai: { baseURL: "http://127.0.0.1:9/v1", apiKey: "OPENAI_API_KEY" } },
    (name) => (name === "OPENAI_API_KEY" ? "sk-test" : undefined),
  );
  expect(model).toBeDefined();
});
