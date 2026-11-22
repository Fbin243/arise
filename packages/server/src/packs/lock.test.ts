import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { emptyLock, lockText, readLock, writeLock } from "./lock.js";
import { tempDir } from "./test-support.js";
import { writeFileSync } from "node:fs";

const entry = (version: string) => ({
  version,
  source: "github:a/b",
  commit: "a".repeat(40),
  hash: `sha256:${"b".repeat(64)}`,
  dependencies: { "z/last": "1.0.0", "a/first": "2.0.0" },
  explicit: true,
});

describe("packs.lock", () => {
  test("is deterministic whatever the insertion order", () => {
    const one = { ...emptyLock(), packs: { "b/two": entry("1.0.0"), "a/one": entry("2.0.0") } };
    const two = { ...emptyLock(), packs: { "a/one": entry("2.0.0"), "b/two": entry("1.0.0") } };
    expect(lockText(one)).toBe(lockText(two));
    expect(lockText(one).indexOf("a/one")).toBeLessThan(lockText(one).indexOf("b/two"));
    expect(lockText(one).indexOf("a/first")).toBeLessThan(lockText(one).indexOf("z/last"));
    expect(lockText(one).endsWith("\n")).toBe(true);
  });

  test("round trips and treats a missing file as empty", () => {
    const dir = tempDir();
    const path = join(dir, "sub", "packs.lock");
    expect(readLock(path)).toEqual(emptyLock());
    const lock = { ...emptyLock(), packs: { "a/one": entry("2.0.0") } };
    writeLock(path, lock);
    expect(readLock(path)).toEqual(lock);
  });

  test("rejects malformed content", () => {
    const dir = tempDir();
    const path = join(dir, "packs.lock");
    writeFileSync(path, "{nope");
    expect(() => readLock(path)).toThrow();
    writeFileSync(path, JSON.stringify({ lockVersion: 1, packs: { "a/one": { version: "1.0.0" } } }));
    expect(() => readLock(path)).toThrow(/commit|hash|source/);
  });
});
