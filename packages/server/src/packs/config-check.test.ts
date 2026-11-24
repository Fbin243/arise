import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isPacksKeyProblem, packsConfigProblems } from "./config-check.js";
import { PACKS_KEY, readPackSettings, withoutPacks } from "./settings.js";
import { tempDir, writeTree } from "./test-support.js";

describe("the packs key in config.yaml", () => {
  test("is removed before the kernel parses the config", () => {
    expect(withoutPacks({ a: 1, [PACKS_KEY]: { x: 1 } })).toEqual({ a: 1 });
  });

  test("core's unknown-key complaint about packs is recognised, others are not", () => {
    const base = { file: "/h/config.yaml", line: 2, col: 1, message: 'unknown key "packs"' };
    expect(isPacksKeyProblem({ ...base, path: "packs" })).toBe(true);
    expect(isPacksKeyProblem({ ...base, path: "packs.a/b" })).toBe(true);
    expect(isPacksKeyProblem({ ...base, path: "other" })).toBe(false);
    expect(isPacksKeyProblem({ ...base, path: "packs", file: "/h/agents/a.yaml" })).toBe(false);
  });

  test("validates the settings shape with positions", () => {
    const dir = tempDir();
    writeTree(dir, {
      "config.yaml": "configVersion: 1\npacks:\n  acme/x:\n    enabled: yes please\n  Bad:\n    enabled: true\n",
    });
    const problems = packsConfigProblems(join(dir, "config.yaml"));
    expect(problems.map((p) => p.path).sort()).toEqual(["packs.Bad", "packs.acme/x.enabled"].sort());
    expect(problems[0]?.line).toBeGreaterThan(1);
    expect(packsConfigProblems(join(dir, "nothing.yaml"))).toEqual([]);
    writeTree(dir, {
      "ok.yaml": "packs:\n  acme/x: { enabled: false, config: { a: 1 } }\n",
      "none.yaml": "configVersion: 1\n",
      "broken.yaml": "packs: [",
    });
    expect(packsConfigProblems(join(dir, "ok.yaml"))).toEqual([]);
    expect(packsConfigProblems(join(dir, "none.yaml"))).toEqual([]);
    expect(packsConfigProblems(join(dir, "broken.yaml"))).toEqual([]);
  });

  test("settings merge with the project overriding the user per pack", () => {
    const home = tempDir();
    const project = tempDir();
    writeTree(home, {
      "config.yaml": "configVersion: 1\npacks:\n  a/one: { enabled: false }\n  a/two: { config: { k: 1 } }\n",
    });
    writeTree(project, { ".arise/config.yaml": "configVersion: 1\npacks:\n  a/one: { enabled: true }\n" });
    const read = readPackSettings(home, project);
    expect(read.problems).toEqual([]);
    expect(read.settings).toEqual({ "a/one": { enabled: true, config: {} }, "a/two": { enabled: true, config: { k: 1 } } });
    writeTree(home, { "config.yaml": "configVersion: 1\npacks: 5\n" });
    expect(readPackSettings(home, null).problems[0]).toContain("packs");
    writeTree(home, { "config.yaml": "configVersion: 1\na: [" });
    expect(readPackSettings(home, null).problems).toHaveLength(1);
    expect(readPackSettings(null, null)).toEqual({ settings: {}, problems: [] });
  });
});
