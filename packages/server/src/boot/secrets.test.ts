import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureApiToken, loadSecrets, webhookSecretFile } from "./secrets.js";
import { createEnv } from "../app/env.js";

function home(): string {
  return mkdtempSync(join(tmpdir(), "arise-secrets-"));
}

test("secrets layer the process environment over .env and never write .env", async () => {
  const dir = home();
  writeFileSync(join(dir, ".env"), "A=file\nB=file\n");
  const env = await loadSecrets(dir, { B: "process" }, () => Promise.resolve("gh-token"), { vault: null });
  expect(env.get("A")).toBe("file");
  expect(env.get("B")).toBe("process");
  expect(env.get("GITHUB_TOKEN")).toBe("gh-token");
  expect(readFileSync(join(dir, ".env"), "utf8")).toBe("A=file\nB=file\n");
});

test("the webhook secret is generated once, stored apart from .env and reused", async () => {
  const dir = home();
  const first = await loadSecrets(dir, {}, () => Promise.resolve(""), { vault: null });
  const secret = first.get("ARISE_WEBHOOK_SECRET") ?? "";
  expect(secret).toHaveLength(48);
  expect(first.get("GITHUB_TOKEN")).toBeUndefined();
  expect(statSync(webhookSecretFile(dir)).mode & 0o777).toBe(0o600);
  const second = await loadSecrets(dir, {}, () => Promise.resolve(""), { vault: null });
  expect(second.get("ARISE_WEBHOOK_SECRET")).toBe(secret);
  const given = await loadSecrets(dir, { ARISE_WEBHOOK_SECRET: "mine", GITHUB_TOKEN: "t" }, () => Promise.reject(new Error("unused")), {
    vault: null,
  });
  expect(given.get("ARISE_WEBHOOK_SECRET")).toBe("mine");
  expect(given.get("GITHUB_TOKEN")).toBe("t");
});

test("API tokens contain 256 random bits, persist privately, and allow an environment override", async () => {
  const dir = home();
  const first = await loadSecrets(dir, {}, () => Promise.resolve(""), { vault: null });
  const token = first.get("ARISE_API_TOKEN") ?? "";
  const file = join(dir, "state", "api-token");
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(readFileSync(file, "utf8").trim()).toBe(token);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const second = await loadSecrets(dir, {}, () => Promise.resolve(""), { vault: null });
  expect(second.get("ARISE_API_TOKEN")).toBe(token);
  expect(await ensureApiToken(dir, createEnv({ ARISE_API_TOKEN: "override" }), { vault: null })).toBe("override");
  expect(readFileSync(file, "utf8").trim()).toBe(token);
  writeFileSync(file, "");
  await expect(ensureApiToken(dir, createEnv({}), { vault: null })).rejects.toThrow("empty");
});

test("an exposed bind requires an explicit API token and never falls back to the token file", async () => {
  const dir = home();
  await expect(loadSecrets(dir, {}, () => Promise.resolve(""), { explicitApiToken: true })).rejects.toThrow("ARISE_API_TOKEN");
  expect(existsSync(join(dir, "state", "api-token"))).toBe(false);
  await expect(ensureApiToken(dir, createEnv({ ARISE_API_TOKEN: "" }), { explicitOnly: true })).rejects.toThrow("not loopback");
  const env = await loadSecrets(dir, { ARISE_API_TOKEN: "explicit" }, () => Promise.resolve(""), { explicitApiToken: true });
  expect(env.get("ARISE_API_TOKEN")).toBe("explicit");
  expect(existsSync(join(dir, "state", "api-token"))).toBe(false);
  writeFileSync(join(dir, ".env"), "ARISE_API_TOKEN=from-dotenv\n");
  expect((await loadSecrets(dir, {}, () => Promise.resolve(""), { explicitApiToken: true })).get("ARISE_API_TOKEN")).toBe("from-dotenv");
});

test("macOS storage migrates the existing API token without changing session authority", async () => {
  const dir = home();
  const file = join(dir, "state", "api-token");
  await ensureApiToken(dir, createEnv({}), { vault: null });
  const legacy = readFileSync(file, "utf8").trim();
  let stored: string | null = null;
  const vault = {
    get: () => Promise.resolve(stored),
    set: (key: { value: string }) => {
      stored = key.value;
      return Promise.resolve();
    },
  };
  const first = createEnv({});
  expect(await ensureApiToken(dir, first, { vault })).toBe(legacy);
  expect(first.get("ARISE_API_TOKEN")).toBe(legacy);
  expect(existsSync(file)).toBe(false);
  expect(await ensureApiToken(dir, createEnv({}), { vault })).toBe(legacy);
});

test("Keychain denial fails boot without creating a fallback token or exposing the secret", async () => {
  const dir = home();
  const env = createEnv({});
  const vault = { get: () => Promise.reject(new Error("Keychain locked")), set: () => Promise.resolve() };
  await expect(ensureApiToken(dir, env, { vault })).rejects.toThrow("Keychain locked");
  expect(env.get("ARISE_API_TOKEN")).toBeUndefined();
  expect(existsSync(join(dir, "state", "api-token"))).toBe(false);
  expect(await ensureApiToken(dir, createEnv({ ARISE_API_TOKEN: "explicit" }), { vault })).toBe("explicit");
});
