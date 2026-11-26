import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CappedLog, LOG_LIMIT } from "./local-linux-log.ts";

test("a log already at its cap permits empty writes but refuses any additional byte", () => {
  const root = mkdtempSync(join(tmpdir(), "local-linux-cap-test-"));
  const path = join(root, "output.log");
  try {
    writeFileSync(path, Buffer.alloc(LOG_LIMIT), { mode: 0o600 });
    const log = new CappedLog(path);
    try {
      expect(log.initiallyExceeded).toBe(false);
      expect(log.append(Buffer.alloc(0))).toBe(true);
      expect(log.append(Buffer.from("overflow"))).toBe(false);
    } finally {
      log.close();
    }
    expect(statSync(path).size).toBe(LOG_LIMIT);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("partial final chunks are capped exactly and existing file permissions are not broadened", () => {
  const root = mkdtempSync(join(tmpdir(), "local-linux-partial-test-"));
  const path = join(root, "output.log");
  try {
    writeFileSync(path, Buffer.alloc(LOG_LIMIT - 2), { mode: 0o600 });
    const log = new CappedLog(path);
    try {
      expect(log.append(Buffer.from("abcd"))).toBe(false);
    } finally {
      log.close();
    }
    expect(statSync(path).size).toBe(LOG_LIMIT);
    expect(readFileSync(path).subarray(-2).toString()).toBe("ab");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
