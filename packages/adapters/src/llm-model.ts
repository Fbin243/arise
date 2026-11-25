import { createOpenAI } from "@ai-sdk/openai";
import type { LlmPricing } from "./llm-pricing.js";

export interface LlmProviderConfig {
  baseURL?: string | undefined;
  apiKey?: string | undefined;
  pricing?: LlmPricing | undefined;
}

type LanguageModel = ReturnType<ReturnType<typeof createOpenAI>["chat"]>;

export function resolveLlmModel(
  ref: string,
  providers: Record<string, LlmProviderConfig>,
  env: (name: string) => string | undefined,
): LanguageModel {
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
  const openai = createOpenAI({
    apiKey: apiKey ?? "",
    ...(cfg.baseURL === undefined ? {} : { baseURL: cfg.baseURL }),
  });
  return openai.chat(model);
}
