import type { createOpenAI } from "@ai-sdk/openai";
import type { LlmPricing } from "./llm-pricing.js";

export interface LlmProviderConfig {
  baseURL?: string | undefined;
  apiKey?: string | undefined;
  pricing?: LlmPricing | undefined;
}

type LanguageModel = ReturnType<ReturnType<typeof createOpenAI>["chat"]>;

export async function resolveLlmModel(
  ref: string,
  providers: Record<string, LlmProviderConfig>,
  env: (name: string) => string | undefined,
): Promise<LanguageModel> {
  const i = ref.indexOf("/");
  if (i < 0) throw new Error(`model must be provider/model: ${ref}`);
  const provider = ref.slice(0, i);
  const model = ref.slice(i + 1);
  const cfg = providers[provider];
  if (cfg === undefined) {
    throw new Error(`llm provider ${provider} is not configured; set llm.providers.${provider} in config.yaml`);
  }
  const keyName = cfg.apiKey;
  const apiKey = keyName === undefined ? undefined : env(keyName);
  if (keyName !== undefined && (apiKey === undefined || apiKey === "")) {
    throw new Error(`llm provider ${provider} is missing env ${keyName}`);
  }
  const { createOpenAI: create } = await import("@ai-sdk/openai");
  const openai = create({
    apiKey: apiKey ?? "",
    ...(cfg.baseURL === undefined ? {} : { baseURL: cfg.baseURL }),
  });
  return openai.chat(model);
}
