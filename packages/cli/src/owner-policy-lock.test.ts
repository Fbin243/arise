import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withOwnerPolicyLock } from "./owner-policy-lock.js";

const directories: string[] = [];
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "opencode", "cli-policy-lock-"));
  directories.push(directory);
  return { directory, file: join(directory, "write.lock") };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test("a private lock is reusable without unlinking and excludes overlapping writers", () => {
  const { file } = fixture();
  writeFileSync(file, "", { mode: 0o600 });
  const inode = statSync(file).ino;
  withOwnerPolicyLock(file, () => {
    expect(() =>
      withOwnerPolicyLock(file, () => {
        throw new Error("Must not acquire");
      }),
    ).toThrow("locked by another writer");
    expect(statSync(file).ino).toBe(inode);
  });
  expect(() =>
    withOwnerPolicyLock(file, () => {
      throw new Error("Write failed");
    }),
  ).toThrow("Write failed");
  let acquired = false;
  withOwnerPolicyLock(file, () => {
    acquired = true;
  });
  expect(acquired).toBe(true);
  expect(statSync(file).ino).toBe(inode);
});

test.each(["public", "symlink", "hardlink", "directory", "fifo"])("an unsafe %s lock is rejected without running a writer", (kind) => {
  const { directory, file } = fixture();
  const target = join(directory, "target");
  writeFileSync(target, "", { mode: 0o600 });
  if (kind === "public") {
    writeFileSync(file, "", { mode: 0o600 });
    chmodSync(file, 0o644);
  }
  if (kind === "symlink") symlinkSync(target, file);
  if (kind === "hardlink") linkSync(target, file);
  if (kind === "directory") mkdirSync(file);
  if (kind === "fifo") expect(Bun.spawnSync(["mkfifo", "-m", "600", file]).exitCode).toBe(0);
  let acquired = false;
  expect(() =>
    withOwnerPolicyLock(file, () => {
      acquired = true;
    }),
  ).toThrow();
  expect(acquired).toBe(false);
  expect(existsSync(file)).toBe(true);
  expect(statSync(target).size).toBe(0);
});
