export interface LlmPricing {
  input: number;
  output: number;
}

const PER_MILLION = 1_000_000;

export function providerOf(ref: string): string {
  const i = ref.indexOf("/");
  return i < 0 ? ref : ref.slice(0, i);
}

export function llmCostUsd(inputTokens: number, outputTokens: number, pricing: LlmPricing | undefined): number {
  if (pricing === undefined) return 0;
  return (inputTokens * pricing.input + outputTokens * pricing.output) / PER_MILLION;
}
