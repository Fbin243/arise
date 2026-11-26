import { expect, test } from "bun:test";
import { claudeEnvironment } from "./claude-environment.js";

test("native login and runtime use a pinned directory without inherited competing authentication", () => {
  const inherited = {
    PATH: "/fake/bin",
    HOME: "/fake/home",
    CLAUDE_CONFIG_DIR: "/other/account",
    CLAUDE_SECURESTORAGE_CONFIG_DIR: "/shared/keychain",
    ANTHROPIC_API_KEY: "fake-key",
    ANTHROPIC_PROFILE: "other",
    ANTHROPIC_BASE_URL: "https://other.test",
    CLAUDE_CODE_OAUTH_TOKEN: "fake-token",
    CLAUDE_CODE_USE_BEDROCK: "true",
    CLAUDE_CODE_HOST_CREDS_FILE: "/other/credentials",
    CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "true",
    CLAUDE_CODE_SESSION_ACCESS_TOKEN: "fake-session",
  };
  expect(claudeEnvironment(inherited, "/owned/account")).toEqual({
    PATH: "/fake/bin",
    HOME: "/fake/home",
    CLAUDE_CONFIG_DIR: "/owned/account",
    ANTHROPIC_CONFIG_DIR: "/owned/account/anthropic",
  });
  expect(inherited.CLAUDE_CONFIG_DIR).toBe("/other/account");
  expect(claudeEnvironment({ PATH: "/fake" })).toEqual({ PATH: "/fake" });
});
