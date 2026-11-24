import { API_VERSION } from "@arise/sdk/plugin";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { ModuleSet } from "@arise/core";
import { helloFiles } from "./hello-pack.js";
import { tempDir, writeTree } from "./test-support.js";
import { validatePack } from "./validate.js";

const options = { set: new ModuleSet([]), inspect: { apiVersion: API_VERSION, which: (bin: string) => Bun.which(bin) } };

function check(files: Record<string, string>) {
  const dir = tempDir();
  writeTree(dir, files);
  return { dir, ...validatePack(dir, options) };
}

describe("pack validate", () => {
  test("accepts a complete pack and warns about missing tests", () => {
    const result = check(helloFiles());
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.files).toBe(3);
    expect(result.warnings).toEqual(["tests/ is missing: add scenarios that arise pack test can run"]);
    expect(result.report?.id).toBe("acme/hello");
  });

  test("reports structural errors with the pack file path", () => {
    const result = check({ ...helloFiles(), "pipelines/bad.yaml": "steps: nope\n" });
    expect(result.ok).toBe(false);
    expect(result.problems.some((p) => p.startsWith(`${join(result.dir, "pipelines", "bad.yaml")}:`))).toBe(true);
  });

  test("reports unknown references and rejects a config.yaml", () => {
    expect(check({ ...helloFiles(), "pipelines/other.yaml": "steps:\n  - id: s\n    uses: ghost.action\n" }).problems.join("\n")).toContain(
      "ghost.action",
    );
    expect(check({ ...helloFiles(), "config.yaml": "configVersion: 1\n" }).problems[0]).toContain("a pack has no config.yaml");
  });

  test("an unknown reference becomes a warning when the pack requires other packs", () => {
    const result = check({
      ...helloFiles({ requires: { packs: { "acme/lib": "^1" } } }),
      "pipelines/other.yaml": "steps:\n  - id: s\n    uses: lib.action\n",
    });
    expect(result.ok).toBe(true);
    expect(result.warnings.some((w) => w.includes("lib.action") && w.includes("required pack"))).toBe(true);
  });

  test("stops at manifest errors and flags symlinks", () => {
    expect(check({ "arise-pack.yaml": "id: x\n" }).ok).toBe(false);
    const dir = tempDir();
    writeTree(dir, helloFiles());
    Bun.spawnSync(["ln", "-s", "/etc/hosts", join(dir, "link")]);
    expect(validatePack(dir, options).problems[0]).toContain("symbolic links");
  });
});
