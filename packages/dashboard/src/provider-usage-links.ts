const links: Record<string, string> = {
  "github-copilot": "https://github.com/settings/copilot",
  "github-copilot-enterprise": "https://github.com/settings/copilot",
  google: "https://aistudio.google.com/usage",
  "google-vertex": "https://console.cloud.google.com/billing",
  openrouter: "https://openrouter.ai/activity",
  deepseek: "https://platform.deepseek.com/usage",
  xai: "https://console.x.ai",
  mistral: "https://console.mistral.ai/usage",
  groq: "https://console.groq.com/dashboard/usage",
  "claude-agent": "https://claude.ai/settings/usage",
};

export function providerUsageLink(provider: string, method: string): string | undefined {
  if (provider === "openai") return method === "oauth" ? "https://chatgpt.com/codex/settings/usage" : "https://platform.openai.com/usage";
  if (provider === "anthropic") return method === "oauth" ? "https://claude.ai/settings/usage" : "https://console.anthropic.com/settings/usage";
  return links[provider];
}
