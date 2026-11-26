import { expect, test } from "bun:test";
import { providerUsageLink } from "./provider-usage-links";

test("official usage links distinguish subscriptions and API billing", () => {
  expect(providerUsageLink("openai", "oauth")).toBe("https://chatgpt.com/codex/settings/usage");
  expect(providerUsageLink("openai", "key")).toBe("https://platform.openai.com/usage");
  expect(providerUsageLink("anthropic", "oauth")).toBe("https://claude.ai/settings/usage");
  expect(providerUsageLink("anthropic", "external")).toBe("https://console.anthropic.com/settings/usage");
  expect(providerUsageLink("github-copilot", "oauth")).toBe("https://github.com/settings/copilot");
  expect(providerUsageLink("openrouter", "key")).toBe("https://openrouter.ai/activity");
  expect(providerUsageLink("custom", "oauth")).toBeUndefined();
});
