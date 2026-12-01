import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkedPath, rejectProtectedTarget, validatedId } from "./path-safety.js";
import { createOwnedTree, ownedTree, removeOwnedTree } from "./safe-tree.js";
import { cleanupStaging, stagingPaths } from "./swap.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-safe-tree-")));
  roots.push(root);
  writeFileSync(join(root, "marker"), "preserved");
  return root;
}

test("cleanup only removes the owned child and unlinks nested symlinks without following them", () => {
  const root = fixture();
  const external = fixture();
  const tree = createOwnedTree(root, "child", "test", "op1");
  mkdirSync(join(root, "child", "nested"));
  writeFileSync(join(root, "child", "nested", "file"), "remove");
  symlinkSync(external, join(root, "child", "nested", "link"));
  removeOwnedTree(tree);
  expect(existsSync(join(root, "child"))).toBe(false);
  expect(readFileSync(join(root, "marker"), "utf8")).toBe("preserved");
  expect(readFileSync(join(external, "marker"), "utf8")).toBe("preserved");
  removeOwnedTree(tree);
  expect(existsSync(root)).toBe(true);
});

test("preexisting directories, wrong ownership and replaced directory identities are preserved", () => {
  const root = fixture();
  mkdirSync(join(root, "existing"));
  writeFileSync(join(root, "existing", "marker"), "keep");
  expect(() => createOwnedTree(root, "existing", "test", "op1")).toThrow();
  expect(ownedTree(root, "existing", "test", "op1")).toBeUndefined();
  const tree = createOwnedTree(root, "owned", "test", "op1");
  expect(() => ownedTree(root, "owned", "test", "op2")).toThrow("ownership");
  renameSync(join(root, "owned"), join(root, "original"));
  createOwnedTree(root, "owned", "test", "op1");
  writeFileSync(join(root, "owned", "marker"), "new");
  expect(() => removeOwnedTree(tree)).toThrow("identity changed");
  expect(readFileSync(join(root, "owned", "marker"), "utf8")).toBe("new");
  expect(readFileSync(join(root, "existing", "marker"), "utf8")).toBe("keep");
});

test("empty, traversal, absolute, home, cwd and ancestor targets are rejected before deletion", () => {
  const root = fixture();
  for (const id of ["", ".", "..", "../escape", "/absolute", "a/b", "a\\b", "x\0y"]) expect(() => validatedId(id)).toThrow();
  for (const path of ["", ".", "/", process.cwd(), dirname(process.cwd()), realpathSync(homedir())])
    expect(() => rejectProtectedTarget(path)).toThrow();
  for (const id of ["", ".", "../escape", "/absolute"]) expect(() => cleanupStaging(join(root, "arise"), id)).toThrow();
  expect(readFileSync(join(root, "marker"), "utf8")).toBe("preserved");
});

test("symlinked staging trees and scoped ancestors are rejected without touching their targets", () => {
  const root = fixture();
  const external = fixture();
  const dest = join(root, "arise");
  writeFileSync(dest, "old");
  const paths = stagingPaths(dest, "op1");
  symlinkSync(external, paths.dir);
  expect(() => cleanupStaging(dest, "op1")).toThrow("symlink");
  symlinkSync(external, join(root, "linked"));
  expect(() => checkedPath(root, "linked/marker")).toThrow("symlink");
  symlinkSync(join(root, "absent"), join(root, "dangling"));
  expect(() => checkedPath(root, "dangling/marker")).toThrow("symlink");
  expect(readFileSync(join(external, "marker"), "utf8")).toBe("preserved");
  expect(readFileSync(dest, "utf8")).toBe("old");
});
