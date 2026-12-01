import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { absolutePath, canonicalRoot, checkedPath, ensureDirectory, relativePath } from "./path-safety.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("absolute and relative path validation rejects normalization and traversal ambiguity", () => {
  for (const path of ["", ".", "/a/../b", "/a/./b", "/a//b", "/a/", "/a\0b"]) expect(() => absolutePath(path)).toThrow();
  for (const path of ["", ".", "..", "../b", "a/../b", "a//b", "a/", "/a", "a\\b", "a\0b"]) expect(() => relativePath(path)).toThrow();
  expect(relativePath(".env")).toBe(".env");
  expect(absolutePath("/")).toBe("/");
});

test("canonical directory roots reject symlinked ancestors and directory creation stays inside its root", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-path-safety-")));
  roots.push(root);
  const actual = join(root, "actual");
  mkdirSync(join(actual, "child"), { recursive: true });
  symlinkSync(actual, join(root, "link"));
  expect(() => canonicalRoot(join(root, "link"))).toThrow();
  expect(() => canonicalRoot(join(root, "link", "child"))).toThrow("symlink");
  expect(ensureDirectory(root, "one/two")).toBe(join(root, "one", "two"));
  expect(checkedPath(root, "one/two/future")).toBe(join(root, "one", "two", "future"));
});
