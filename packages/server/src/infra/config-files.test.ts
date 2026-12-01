import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadConfigFile, loadRepoConfig, mergeRoutes } from "./config-files.js";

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

test("project routes are evaluated before user routes and the project closing entry wins", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-config-"));
  const repo = join(dir, "repo");
  const home = join(dir, "home");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(home, "config.yaml"), "routes:\n  - { id: user-a, pipeline: a }\n  - else: reject\n");
  writeFileSync(join(repo, ".arise", "config.yaml"), "routes:\n  - { id: project-b, pipeline: b }\n");
  expect(loadRepoConfig(repo, home).config.routes.map((r) => ("id" in r ? r.id : "else"))).toEqual(["project-b", "user-a", "else"]);
  writeFileSync(
    join(repo, ".arise", "config.yaml"),
    "routes:\n  - { id: project-b, pipeline: b }\n  - { else: reply, deliver: [local] }\n",
  );
  expect(loadRepoConfig(repo, home).config.routes.map((r) => ("id" in r ? r.id : "else"))).toEqual(["project-b", "user-a", "else"]);
  expect(loadRepoConfig(repo, home).config.routes.at(-1)).toEqual({ else: "reply", deliver: ["local"] });
  writeFileSync(join(repo, ".arise", "config.yaml"), "workspace: { keep: true }\n");
  expect(loadRepoConfig(repo, home).config.routes).toHaveLength(2);
  expect(mergeRoutes(undefined, "nope")).toEqual([]);
});

test("only user configuration can grant automation and invalid grants fail closed", () => {
  const dir = mkdtempSync(join(tmpdir(), "arise-approval-config-"));
  const repo = join(dir, "repo");
  const home = join(dir, "home");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(home);
  const user = join(home, "config.yaml");
  const project = join(repo, ".arise", "config.yaml");
  expect(loadRepoConfig(repo, home).config.approval).toEqual({ allow: [] });
  writeFileSync(user, "approval: { allow: [request_submit] }\n");
  expect(loadRepoConfig(repo, home).config.approval.allow).toEqual(["request_submit"]);
  writeFileSync(project, "approval: { allow: [] }\n");
  expect(() => loadRepoConfig(repo, home)).toThrow("user-scoped");
  writeFileSync(project, "");
  writeFileSync(user, "approval: { allow: [provider_connect] }\n");
  expect(() => loadRepoConfig(repo, home)).toThrow();
});
