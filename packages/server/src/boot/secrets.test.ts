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
  const env = await loadSecrets(dir, { B: "process" }, () => Promise.resolve("gh-token"));
  expect(env.get("A")).toBe("file");
  expect(env.get("B")).toBe("process");
  expect(env.get("GITHUB_TOKEN")).toBe("gh-token");
  expect(readFileSync(join(dir, ".env"), "utf8")).toBe("A=file\nB=file\n");
});

test("the webhook secret is generated once, stored apart from .env and reused", async () => {
  const dir = home();
  const first = await loadSecrets(dir, {}, () => Promise.resolve(""));
  const secret = first.get("ARISE_WEBHOOK_SECRET") ?? "";
  expect(secret).toHaveLength(48);
  expect(first.get("GITHUB_TOKEN")).toBeUndefined();
  expect(statSync(webhookSecretFile(dir)).mode & 0o777).toBe(0o600);
  const second = await loadSecrets(dir, {}, () => Promise.resolve(""));
  expect(second.get("ARISE_WEBHOOK_SECRET")).toBe(secret);
  const given = await loadSecrets(dir, { ARISE_WEBHOOK_SECRET: "mine", GITHUB_TOKEN: "t" }, () => Promise.reject(new Error("unused")));
  expect(given.get("ARISE_WEBHOOK_SECRET")).toBe("mine");
  expect(given.get("GITHUB_TOKEN")).toBe("t");
});

test("API tokens contain 256 random bits, persist privately, and allow an environment override", async () => {
  const dir = home();
  const first = await loadSecrets(dir, {}, () => Promise.resolve(""));
  const token = first.get("ARISE_API_TOKEN") ?? "";
  const file = join(dir, "state", "api-token");
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(readFileSync(file, "utf8").trim()).toBe(token);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const second = await loadSecrets(dir, {}, () => Promise.resolve(""));
  expect(second.get("ARISE_API_TOKEN")).toBe(token);
  expect(ensureApiToken(dir, createEnv({ ARISE_API_TOKEN: "override" }))).toBe("override");
  expect(readFileSync(file, "utf8").trim()).toBe(token);
  writeFileSync(file, "");
  expect(() => ensureApiToken(dir, createEnv({}))).toThrow("empty");
});

test("an exposed bind requires an explicit API token and never falls back to the token file", async () => {
  const dir = home();
  await expect(loadSecrets(dir, {}, () => Promise.resolve(""), true)).rejects.toThrow("ARISE_API_TOKEN");
  expect(existsSync(join(dir, "state", "api-token"))).toBe(false);
  expect(() => ensureApiToken(dir, createEnv({ ARISE_API_TOKEN: "" }), true)).toThrow("not loopback");
  const env = await loadSecrets(dir, { ARISE_API_TOKEN: "explicit" }, () => Promise.resolve(""), true);
  expect(env.get("ARISE_API_TOKEN")).toBe("explicit");
  expect(existsSync(join(dir, "state", "api-token"))).toBe(false);
  writeFileSync(join(dir, ".env"), "ARISE_API_TOKEN=from-dotenv\n");
  expect((await loadSecrets(dir, {}, () => Promise.resolve(""), true)).get("ARISE_API_TOKEN")).toBe("from-dotenv");
});
