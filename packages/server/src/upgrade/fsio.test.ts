import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendDurable, fsyncPath, writeAtomic } from "./fsio.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const path = mkdtempSync(join(tmpdir(), "arise-fsio-"));
  dirs.push(path);
  return path;
}

test("atomic writes replace the target whole, leave no temp file and keep the mode private", () => {
  const root = tmp();
  const file = join(root, "a", "plan.json");
  writeAtomic(file, "one");
  writeAtomic(file, "two");
  expect(readFileSync(file, "utf8")).toBe("two");
  expect(readdirSync(join(root, "a"))).toEqual(["plan.json"]);
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("durable appends accumulate lines", () => {
  const file = join(tmp(), "x", "journal");
  appendDurable(file, "a\n");
  appendDurable(file, "b\n");
  expect(readFileSync(file, "utf8")).toBe("a\nb\n");
  fsyncPath(file);
  expect(existsSync(file)).toBe(true);
});

test("unknown atomic temporary files and symlink append targets are preserved without following them", () => {
  const root = tmp();
  const file = join(root, "state");
  const temp = `${file}.tmp-${String(process.pid)}`;
  const victim = join(root, "victim");
  writeFileSync(file, "original");
  writeFileSync(temp, "unknown evidence");
  writeFileSync(victim, "preserve");
  expect(() => writeAtomic(file, "changed")).toThrow();
  expect(readFileSync(temp, "utf8")).toBe("unknown evidence");
  expect(readFileSync(file, "utf8")).toBe("original");
  unlinkSync(temp);
  symlinkSync(victim, temp);
  expect(() => writeAtomic(file, "changed")).toThrow();
  expect(() => appendDurable(temp, "changed")).toThrow();
  expect(readFileSync(victim, "utf8")).toBe("preserve");
});
