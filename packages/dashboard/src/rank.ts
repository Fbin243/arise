export type Rank = "S" | "A" | "B" | "C" | "D";

const tiers: [Rank, RegExp][] = [
  ["C", /nano|lite|tiny|small|[^a-z]1b|[^a-z]3b|[^a-z]7b|[^a-z]8b/],
  ["B", /haiku|mini|flash|[^a-z]14b|[^a-z]32b/],
  ["S", /opus|gpt-5|[^a-z]o[13](-|$)|ultra|grok-4|-pro\b|[^a-z]r1/],
  ["A", /sonnet|gpt-4|gemini|grok|deepseek|qwen|llama|mistral|kimi|glm/],
];

export function rankOf(model: string | null | undefined): Rank | null {
  if (!model) return null;
  const name = ` ${model.toLowerCase()}`;
  return tiers.find(([, re]) => re.test(name))?.[0] ?? null;
}
