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
    description: "Verify the existing official Claude Code subscription login on the daemon host, then save a legacy shared-login profile. This does not start an isolated login; use a new sign-in for independent accounts. Use claude-agent/ models rather than Anthropic API models.",
    command: "claude auth status --json",
    url: "https://code.claude.com/docs/en/authentication",
  };
  if (provider === "claude-agent" && method.id === "claude-login") return {
    title: "Claude Pro / Max subscription",
    description: "Sign in through the official Claude Code app, not an Anthropic API key. Each new account has isolated login, runtime and history directories. A profile is saved only after Pro / Max authentication succeeds; failed attempts leave other accounts unchanged. No Claude session token is collected or copied into Arise. Use models under claude-agent/, not anthropic/.",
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
