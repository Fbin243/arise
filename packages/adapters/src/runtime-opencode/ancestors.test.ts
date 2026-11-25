import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ancestorGuidance, ancestorWarner, repositoryRoot } from "./ancestors.js";

const base = mkdtempSync(join(tmpdir(), "arise-ancestors-"));
const outer = join(base, "outer");
const repository = join(outer, "inner", "repo");
const worktree = join(repository, "packages", "web");

mkdirSync(join(repository, ".git"), { recursive: true });
mkdirSync(worktree, { recursive: true });
mkdirSync(join(outer, ".opencode"), { recursive: true });
mkdirSync(join(outer, "inner"), { recursive: true });
writeFileSync(join(outer, "AGENTS.md"), "x");
writeFileSync(join(outer, ".opencode", "opencode.jsonc"), "{}");
writeFileSync(join(outer, "inner", "CLAUDE.md"), "x");
writeFileSync(join(outer, "inner", "opencode.json"), "{}");
writeFileSync(join(repository, "AGENTS.md"), "inside the repository");
writeFileSync(join(repository, "opencode.json"), "{}");

afterAll(() => rmSync(base, { recursive: true, force: true }));

test("finds the repository root from a nested directory", () => {
  expect(repositoryRoot(worktree)).toBe(repository);
  expect(repositoryRoot(repository)).toBe(repository);
});

test("treats the directory itself as the root outside any repository", () => {
  const loose = join(base, "loose");
  mkdirSync(loose, { recursive: true });
  writeFileSync(join(loose, "AGENTS.md"), "x");
  writeFileSync(join(base, "CLAUDE.md"), "x");
  expect(repositoryRoot("/")).toBe("/");
  const found = ancestorGuidance(loose);
  expect(found).toContain(join(base, "CLAUDE.md"));
  expect(found).not.toContain(join(loose, "AGENTS.md"));
});

test("lists only files above the repository root", () => {
  const found = ancestorGuidance(worktree);
  expect(found).toContain(join(outer, "AGENTS.md"));
  expect(found).toContain(join(outer, ".opencode", "opencode.jsonc"));
  expect(found).toContain(join(outer, "inner", "CLAUDE.md"));
  expect(found).toContain(join(outer, "inner", "opencode.json"));
  expect(found).not.toContain(join(repository, "AGENTS.md"));
  expect(found).not.toContain(join(repository, "opencode.json"));
});

test("warns once per path and never blocks", () => {
  const warnings: string[] = [];
  const check = ancestorWarner((message) => warnings.push(message));
  check(worktree);
  const first = warnings.length;
  expect(warnings.some((message) => message.includes(join(outer, "AGENTS.md")))).toBe(true);
  check(worktree);
  check(repository);
  expect(warnings).toHaveLength(first);
});
