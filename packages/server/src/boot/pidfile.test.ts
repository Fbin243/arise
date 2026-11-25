import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pidFilePath } from "./env.js";
import { removePidFile, writePidFile } from "./pidfile.js";

function home(): string {
  return mkdtempSync(join(tmpdir(), "arise-pidfile-"));
}

test("the pidfile holds the daemon pid, then the parent pid when one is set, and is private", () => {
  const dir = home();
  writePidFile(dir, 4001, undefined);
  expect(readFileSync(pidFilePath(dir), "utf8")).toBe("4001\n");
  writePidFile(dir, 4001, 99);
  expect(readFileSync(pidFilePath(dir), "utf8")).toBe("4001\n99\n");
  expect(statSync(pidFilePath(dir)).mode & 0o777).toBe(0o600);
});

test("the pidfile mode is tightened when the file already existed with looser permissions", () => {
  const dir = home();
  writePidFile(dir, 1, undefined);
  writeFileSync(pidFilePath(dir), "old\n", { mode: 0o644 });
  writePidFile(dir, 2, 3);
  expect(statSync(pidFilePath(dir)).mode & 0o777).toBe(0o600);
});

test("removing the pidfile only deletes the file written by the same daemon", () => {
  const dir = home();
  writePidFile(dir, 10, 5);
  removePidFile(dir, 11);
  expect(existsSync(pidFilePath(dir))).toBe(true);
  removePidFile(dir, 10);
  expect(existsSync(pidFilePath(dir))).toBe(false);
  expect(() => removePidFile(dir, 10)).not.toThrow();
});
