import { afterEach, expect, test } from "bun:test";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sourceRoot } from "../boot/assets.js";
import { atomicAuthoring, authoringPath, listAuthoring, readAuthoring, type AuthoringRef } from "./authoring-files.js";

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(): AuthoringRef {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "arise-author-files-")));
  directories.push(dir);
  mkdirSync(join(dir, "scripts"));
  return { target: { scope: "user", dir, repo: undefined }, folder: "scripts", id: "demo.sh" };
}

test("rejects source-tree reads and writes before accessing contents", () => {
  const root = sourceRoot();
  expect(root).not.toBeNull();
  if (root === null) throw new Error("expected source checkout fixture");
  const ref: AuthoringRef = { target: { scope: "user", dir: join(root, ".arise"), repo: undefined }, folder: "scripts", id: "demo.sh" };
  expect(() => readAuthoring(ref)).toThrow("source tree");
  expect(() => atomicAuthoring(ref, "text", false)).toThrow("source tree");
  expect(() => listAuthoring(ref, 10)).toThrow("source tree");
});

test("rejects hard-linked files and symlinked roots including dangling links", () => {
  const ref = fixture();
  writeFileSync(join(ref.target.dir, "original"), "private");
  linkSync(join(ref.target.dir, "original"), join(ref.target.dir, "scripts", ref.id));
  expect(() => readAuthoring(ref)).toThrow("regular unlinked file");
  expect(() => atomicAuthoring(ref, "changed", false)).toThrow("regular unlinked file");
  const second = fixture();
  symlinkSync(join(second.target.dir, "missing"), join(second.target.dir, "scripts", second.id));
  expect(() => readAuthoring(second)).toThrow("symlinks");
  const root = { ...second, target: { ...second.target, dir: join(second.target.dir, "alias") } };
  symlinkSync(second.target.dir, root.target.dir);
  expect(() => authoringPath(root)).toThrow("symlinks");
});

test("bounds existing file reads and rejects non UTF-8 content", () => {
  const ref = fixture();
  const path = authoringPath(ref);
  writeFileSync(path, Buffer.alloc(262_145));
  expect(() => readAuthoring(ref)).toThrow("byte limit");
  writeFileSync(path, Buffer.from([0xff]));
  expect(() => readAuthoring(ref)).toThrow("UTF-8");
});

test("stops scanning at the bounded entry ceiling even when no valid entries exist", () => {
  const ref = fixture();
  for (let i = 0; i < 1010; i += 1) writeFileSync(join(ref.target.dir, "scripts", `.skip-${String(i)}`), "");
  expect(listAuthoring(ref, 200)).toEqual({ items: [], truncated: true });
});
