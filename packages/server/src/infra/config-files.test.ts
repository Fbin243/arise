import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadConfigFile, loadRepoConfig } from "./config-files.js";

test("config files reject non-mappings and unsupported keys without a version marker", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-"));
  const file = join(dir, "config.yaml");
  expect(loadConfigFile(file).config.workspace.base).toBe("main");
  for (const text of ["[]", "hello"]) {
    writeFileSync(file, text);
    expect(() => loadConfigFile(file)).toThrow("expected a mapping");
  }
  writeFileSync(file, "integrations: {}\n");
  expect(() => loadConfigFile(file)).toThrow("unsupported key, use modules");
  writeFileSync(file, "packs: {}\nworkspace: { base: trunk }\n");
  expect(loadConfigFile(file).config.workspace.base).toBe("trunk");
});

test("repository layers are validated before merging and preserve current settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-"));
  const repo = join(dir, "repo");
  const home = join(dir, "home");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(home);
  const project = join(repo, ".arise", "config.yaml");
  const user = join(home, "config.yaml");
  writeFileSync(user, "workspace: { base: trunk }\nlimits: { maxConcurrent: 3 }\n");
  writeFileSync(project, "workspace: { keep: true }\n");
  expect(loadRepoConfig(repo, home).config).toMatchObject({
    workspace: { base: "trunk", keep: true },
    limits: { maxConcurrent: 3 },
  });
  expect(loadRepoConfig(repo).config.workspace).toEqual({ base: "main", keep: true });
  writeFileSync(user, "workspace: { baseBranch: trunk }\n");
  writeFileSync(project, "workspace: { base: main }\n");
  expect(() => loadRepoConfig(repo, home)).toThrow("unsupported key, use workspace.base");
});
