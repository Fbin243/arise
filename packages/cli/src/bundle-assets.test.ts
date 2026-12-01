import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAgentSkills, registerAgentSkillFiles } from "./bundle-assets.js";

const directories: string[] = [];

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-bundle-"));
  directories.push(dir);
  mkdirSync(join(dir, "arise-setup", "references"), { recursive: true });
  writeFileSync(join(dir, "arise-setup", "SKILL.md"), "---\nname: arise-setup\n---\n# Setup\n");
  writeFileSync(join(dir, "arise-setup", "references", "safety.md"), "# Safety\n");
  return dir;
}

afterEach(() => {
  registerAgentSkillFiles();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test("reads the same complete skill bundle from source and embedded file manifests", async () => {
  const root = fixture();
  const source = await readAgentSkills({ root });
  const files = {
    "defaults/agent-skills/arise-setup/SKILL.md": join(root, "arise-setup", "SKILL.md"),
    "defaults/agent-skills/arise-setup/references/safety.md": join(root, "arise-setup", "references", "safety.md"),
    "defaults/config.yaml": "never-read",
  };
  expect(await readAgentSkills({ files })).toEqual(source);
  expect(source[0]?.files["references/safety.md"]).toBe("# Safety\n");
});

test("rejects escaping and malformed embedded paths before opening files", async () => {
  for (const path of ["../SKILL.md", "arise-setup/../SKILL.md", "arise-setup/references\\escape.md", "Invalid/SKILL.md"]) {
    await expect(readAgentSkills({ files: { [`defaults/agent-skills/${path}`]: "never-read" } })).rejects.toThrow("Invalid bundled");
  }
});

test("rejects symlinks, invalid UTF8, oversized files and incomplete skills", async () => {
  const root = fixture();
  const link = join(root, "arise-setup", "link.md");
  symlinkSync(join(root, "arise-setup", "SKILL.md"), link);
  await expect(readAgentSkills({ root })).rejects.toThrow("symlinks");
  rmSync(link);
  writeFileSync(join(root, "arise-setup", "SKILL.md"), new Uint8Array([255]));
  await expect(readAgentSkills({ root })).rejects.toThrow();
  writeFileSync(join(root, "arise-setup", "SKILL.md"), "x".repeat(128 * 1024 + 1));
  await expect(readAgentSkills({ root })).rejects.toThrow("size limit");
  rmSync(join(root, "arise-setup", "SKILL.md"));
  await expect(readAgentSkills({ root })).rejects.toThrow("missing SKILL.md");
});

test("manifest registration excludes daemon defaults without extracting or writing them", async () => {
  const root = fixture();
  const files = { "defaults/agent-skills/arise-setup/SKILL.md": join(root, "arise-setup", "SKILL.md") };
  const expected = await readAgentSkills({ files });
  registerAgentSkillFiles({ ...files, "defaults/config.yaml": "never-read" });
  expect(await readAgentSkills()).toEqual(expected);
});
