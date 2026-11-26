import type { Provider } from "./api";

const aliases: Record<string, string> = {
  anthropic: "Claude API",
  "claude-agent": "Anthropic Claude Code subscription Pro Max native login",
  google: "Gemini AI Studio API",
  "google-vertex": "Google Cloud Gemini ADC application default credentials",
};

export function providerSearchTerms(id: string): string {
  return aliases[id] ?? "";
}

export interface ConnectionHelp {
  title: string;
  description: string;
  command?: string;
  url: string;
}

export function connectionHelp(provider: string, method: Provider["methods"][number]): ConnectionHelp | undefined {
  if (provider === "claude-agent" && method.id === "claude-login-existing") return {
    title: "Use the existing Claude Pro / Max session",
    description: "Verify the official Claude Code subscription login on the daemon host, then save a profile. This does not start a new login. All native profiles share that Claude Code identity; use claude-agent/ models rather than Anthropic API models.",
    command: "claude auth status --json",
    url: "https://code.claude.com/docs/en/authentication",
  };
  if (provider === "claude-agent" && method.id === "claude-login") return {
    title: "Claude Pro / Max subscription",
    description: "Sign in through the official Claude Code app, not an Anthropic API key. Arise opens Claude Code's subscription login and saves a profile only after Pro / Max authentication succeeds. The native login is shared on the daemon host, so these profiles are not independent Claude accounts. No Claude session token is collected or copied into Arise. Use models under claude-agent/, not anthropic/.",
    command: "claude auth login --claudeai",
    url: "https://code.claude.com/docs/en/authentication",
  };
  if (method.kind !== "external") return;
  if (provider === "google-vertex" && method.id === "google-adc") return {
    title: "Prepare Google Cloud credentials",
    description: "Create Application Default Credentials on the daemon host, then choose the project and location below. A normal gcloud login alone is not Application Default Credentials. A service-account environment is also supported by the runtime.",
    command: "gcloud auth application-default login",
    url: "https://cloud.google.com/docs/authentication/provide-credentials-adc",
  };
  if (provider === "amazon-bedrock" && method.id === "aws-profile") return {
    title: "Prepare an AWS profile",
    description: "Configure the AWS profile on the daemon host. For an SSO profile, sign in first with aws sso login --profile followed by your profile name, then select it below. Arise uses the runtime's AWS credential chain.",
    url: "https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html",
  };
  return undefined;
}
