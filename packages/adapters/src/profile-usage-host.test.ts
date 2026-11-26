import { expect, test } from "bun:test";
import {
  claudePlanLabel,
  claudeKeychainService,
  defaultClaudeHostSources,
  parseClaudeHostCredential,
  readClaudeHostCredential,
  type ClaudeHostSources,
} from "./profile-usage-host.js";
import { createHash } from "node:crypto";

const stored = JSON.stringify({
  claudeAiOauth: {
    accessToken: "host-secret",
    refreshToken: "refresh",
    expiresAt: 5000,
    scopes: ["user:profile"],
    subscriptionType: "max",
  },
});

function sources(overrides: Partial<ClaudeHostSources>): ClaudeHostSources {
  return { platform: "darwin", configDir: "/cfg", keychain: async () => undefined, readFile: async () => undefined, ...overrides };
}

test("credential JSON yields only the access token, expiry and subscription", () => {
  expect(parseClaudeHostCredential(stored)).toEqual({ accessToken: "host-secret", expiresAt: 5000, subscriptionType: "max" });
  expect(parseClaudeHostCredential(JSON.stringify({ claudeAiOauth: { accessToken: "t" } }))).toEqual({ accessToken: "t" });
  expect(parseClaudeHostCredential(Buffer.from(stored).toString("hex"))?.accessToken).toBe("host-secret");
  for (const text of [
    "",
    "not json",
    "[]",
    "{}",
    JSON.stringify({ claudeAiOauth: { accessToken: "" } }),
    JSON.stringify({ claudeAiOauth: 1 }),
  ]) {
    expect(parseClaudeHostCredential(text)).toBeUndefined();
  }
});

test("plan labels are capitalised", () => {
  expect(claudePlanLabel("max")).toBe("Max");
  expect(claudePlanLabel("pro")).toBe("Pro");
});

test("isolated usage selects only the native keychain service and file belonging to that namespace", async () => {
  const directory = "/fake/accounts/work/claude";
  const digest = createHash("sha256").update(directory).digest("hex").slice(0, 8);
  expect(claudeKeychainService(directory)).toBe(`Claude Code-credentials-${digest}`);
  expect(claudeKeychainService()).toBe("Claude Code-credentials");
  expect(claudeKeychainService("/fake/cafe\u0301")).toBe(claudeKeychainService("/fake/caf\u00e9"));
  expect(defaultClaudeHostSources(directory).configDir).toBe(directory);
  const paths: string[] = [];
  const credential = await readClaudeHostCredential(
    sources({
      platform: "linux",
      configDir: directory,
      readFile: async (path) => {
        paths.push(path);
        return stored;
      },
    }),
  );
  expect(paths).toEqual([`${directory}/.credentials.json`]);
  expect(credential?.accessToken).toBe("host-secret");
});

test("macOS reads the keychain first and falls back to the credentials file", async () => {
  const paths: string[] = [];
  const fromKeychain = await readClaudeHostCredential(
    sources({
      keychain: async () => stored,
      readFile: async (path) => {
        paths.push(path);
        return "";
      },
    }),
  );
  expect(fromKeychain?.accessToken).toBe("host-secret");
  expect(paths).toEqual([]);
  const fromFile = await readClaudeHostCredential(
    sources({
      keychain: async () => "garbage",
      readFile: async (path) => {
        paths.push(path);
        return stored;
      },
    }),
  );
  expect(fromFile?.subscriptionType).toBe("max");
  expect(paths).toEqual(["/cfg/.credentials.json"]);
});

test("other platforms skip the keychain and a missing credential is undefined", async () => {
  let asked = false;
  const result = await readClaudeHostCredential(
    sources({
      platform: "linux",
      keychain: async () => {
        asked = true;
        return stored;
      },
    }),
  );
  expect(asked).toBe(false);
  expect(result).toBeUndefined();
});

test("default sources point at the Claude config directory of this host", async () => {
  const defaults = defaultClaudeHostSources();
  expect(defaults.configDir.endsWith(".claude")).toBe(true);
  expect(await defaults.readFile("/definitely/not/a/real/path/credentials.json")).toBeUndefined();
});
