export function claudeEnvironment(inherited: NodeJS.ProcessEnv, directory?: string): NodeJS.ProcessEnv {
  const env = { ...inherited };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith("ANTHROPIC_") ||
      key.startsWith("CLAUDE_CODE_USE_") ||
      key.startsWith("CLAUDE_CODE_OAUTH_") ||
      key.startsWith("CLAUDE_CODE_HOST_") ||
      key === "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST" ||
      key === "CLAUDE_CODE_SESSION_ACCESS_TOKEN" ||
      (key === "CLAUDE_SECURESTORAGE_CONFIG_DIR" && directory !== undefined)
    ) {
      delete env[key];
    }
  }
  if (directory !== undefined) {
    env["CLAUDE_CONFIG_DIR"] = directory;
    env["ANTHROPIC_CONFIG_DIR"] = join(directory, "anthropic");
  }
  return env;
}
import { join } from "node:path";
