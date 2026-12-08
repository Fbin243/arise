import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localSecret, type SecretVault } from "./local-secret.js";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "arise-local-secret-"));
  homes.push(home);
  const file = join(home, "state", "credential");
  mkdirSync(join(home, "state"));
  const values = new Map<string, string>();
  const vault: SecretVault = {
    get: (key) => Promise.resolve(values.get(`${key.service}/${key.name}`) ?? null),
    set: (key) => {
      values.set(`${key.service}/${key.name}`, key.value);
      return Promise.resolve();
    },
  };
  return { home, file, vault, values, location: { home, name: "credential" } };
}

test("migrates the same credential, verifies storage, removes plaintext and isolates homes", async () => {
  const a = fixture();
  const b = fixture();
  writeFileSync(a.file, "existing\n");
  expect(await localSecret(a.location, a.vault)).toBe("existing");
  expect(existsSync(a.file)).toBe(false);
  expect(await localSecret(a.location, a.vault)).toBe("existing");
  expect([...a.values.values()]).toEqual(["existing"]);
  expect([...a.values.keys()][0]).toContain("arise.local/");
  expect(await localSecret({ ...b.location, create: () => "other" }, a.vault)).toBe("other");
  expect(a.values.size).toBe(2);
  expect(existsSync(b.file)).toBe(false);
});

test("never deletes plaintext or falls back when vault writes or verification fail", async () => {
  const f = fixture();
  writeFileSync(f.file, "existing");
  const denied: SecretVault = { get: () => Promise.resolve(null), set: () => Promise.reject(new Error("locked")) };
  await expect(localSecret(f.location, denied)).rejects.toThrow("locked");
  expect(readFileSync(f.file, "utf8")).toBe("existing");
  const lost: SecretVault = { get: () => Promise.resolve(null), set: () => Promise.resolve() };
  await expect(localSecret(f.location, lost)).rejects.toThrow("verification");
  expect(readFileSync(f.file, "utf8")).toBe("existing");
  await expect(localSecret(f.location, { ...denied, get: () => Promise.reject(new Error("denied")) })).rejects.toThrow("denied");
});

test("rejects missing, empty and conflicting credentials without rotation", async () => {
  const f = fixture();
  await expect(localSecret(f.location, f.vault)).rejects.toThrow("missing");
  writeFileSync(f.file, "");
  await expect(localSecret(f.location, f.vault)).rejects.toThrow("empty");
  const key = `arise.local/${realpathSync(f.home)}:credential`;
  f.values.set(key, "");
  await expect(localSecret(f.location, f.vault)).rejects.toThrow("empty");
  f.values.set(key, "stored");
  writeFileSync(f.file, "different");
  await expect(localSecret(f.location, f.vault)).rejects.toThrow("conflicts");
  expect(readFileSync(f.file, "utf8")).toBe("different");
  writeFileSync(f.file, "stored");
  expect(await localSecret(f.location, f.vault)).toBe("stored");
  expect(existsSync(f.file)).toBe(false);
});

test("file storage remains private and stable without a vault", async () => {
  const f = fixture();
  await expect(localSecret(f.location, null)).rejects.toThrow("missing");
  expect(await localSecret({ ...f.location, create: () => "generated" }, null)).toBe("generated");
  expect(await localSecret(f.location, null)).toBe("generated");
  expect(statSync(f.file).mode & 0o777).toBe(0o600);
  writeFileSync(f.file, "");
  await expect(localSecret(f.location, null)).rejects.toThrow("empty");
  rmSync(f.file);
  await expect(localSecret({ ...f.location, create: () => "" }, null)).rejects.toThrow("empty");
});
