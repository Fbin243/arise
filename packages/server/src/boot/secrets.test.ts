import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSecrets, webhookSecretFile } from "./secrets.js";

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
