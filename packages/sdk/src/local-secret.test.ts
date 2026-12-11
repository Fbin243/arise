import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cachedLocalSecret, localSecret, type SecretVault } from "./local-secret.js";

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

test("shares in-flight and completed reads across callers and canonical homes", async () => {
  const f = fixture();
  let reads = 0;
  let finish: (value: string | null) => void = () => {
    throw new Error("read not started");
  };
  const vault: SecretVault = {
    get: () => {
      reads++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    set: () => Promise.reject(new Error("must not write")),
  };
  const first = cachedLocalSecret(f.location, vault);
  const second = cachedLocalSecret({ ...f.location, home: join(f.home, "state", "..") }, vault);
  expect(second).toBe(first);
  expect(reads).toBe(1);
  finish("stored");
  expect(await first).toBe("stored");
  expect(await cachedLocalSecret(f.location, vault)).toBe("stored");
  expect(reads).toBe(1);
});

test("remembers denied reads without retrying or falling back to plaintext", async () => {
  const f = fixture();
  writeFileSync(f.file, "legacy");
  let reads = 0;
  const vault: SecretVault = {
    get: () => {
      reads++;
      return Promise.reject(new Error("denied"));
    },
    set: () => Promise.reject(new Error("must not write")),
  };
  await expect(cachedLocalSecret(f.location, vault)).rejects.toThrow("denied");
  await expect(cachedLocalSecret(f.location, vault)).rejects.toThrow("denied");
  expect(reads).toBe(1);
  expect(readFileSync(f.file, "utf8")).toBe("legacy");
});

test("isolates cached credentials by home, name and vault and still verifies migration", async () => {
  const a = fixture();
  const b = fixture();
  writeFileSync(a.file, "legacy");
  expect(await cachedLocalSecret(a.location, a.vault)).toBe("legacy");
  expect(existsSync(a.file)).toBe(false);
  expect(await cachedLocalSecret({ ...b.location, create: () => "other-home" }, a.vault)).toBe("other-home");
  expect(await cachedLocalSecret({ home: a.home, name: "other", create: () => "other-name" }, a.vault)).toBe("other-name");
  expect(await cachedLocalSecret({ ...a.location, create: () => "other-vault" }, b.vault)).toBe("other-vault");
  expect(a.values.size).toBe(3);
  expect(await cachedLocalSecret({ ...fixture().location, create: () => "file" }, null)).toBe("file");
});
