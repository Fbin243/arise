import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { defaultSkillsDest, expandHome, findSkills, formatImportReport, importSkills, rewriteLine, rewriteText } from "./skills-import.js";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "skills-import-"));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

describe("rewriteLine", () => {
  it("rewrites .opencode/skills paths with any prefix", () => {
    expect(rewriteLine("see .opencode/skills/x/SKILL.md")).toBe("see ~/.arise/skills/x/SKILL.md");
    expect(rewriteLine("cat $REPO/.opencode/skills/x/a.md")).toBe("cat ~/.arise/skills/x/a.md");
    expect(rewriteLine("~/.config/opencode/skills/x")).toBe("~/.config/opencode/skills/x");
  });

  it("rewrites shadows paths", () => {
    expect(rewriteLine("load shadows/me/skills/x/SKILL.md")).toBe("load ~/.arise/skills/x/SKILL.md");
    expect(rewriteLine("read ./shadows/me/notes.md")).toBe("read ~/.arise/notes.md");
    expect(rewriteLine("myshadows/a/b")).toBe("myshadows/a/b");
  });

  it("rewrites arise inventory and drops --shadow flags", () => {
    expect(rewriteLine("run `arise inventory ls --shadow me`")).toBe("run `arise skills ls`");
    expect(rewriteLine("arise watch ls --shadow=me")).toBe("arise watch ls");
    expect(rewriteLine("plain text")).toBe("plain text");
  });
});

describe("rewriteText", () => {
  it("records each rewrite with line numbers and flags dropped commands", () => {
    const res = rewriteText("a/SKILL.md", "title\nuse arise inventory\nthen arise chronicle record");
    expect(res.text).toBe("title\nuse arise skills\nthen arise chronicle record");
    expect(res.rewrites).toEqual([{ file: "a/SKILL.md", line: 2, before: "use arise inventory", after: "use arise skills" }]);
    expect(res.notices).toHaveLength(1);
    expect(res.notices[0]?.line).toBe(3);
  });
});

describe("importSkills", () => {
  const files = {
    "one/SKILL.md": "x\nsee .opencode/skills/one/ref.md\n",
    "one/refs/ref.md": "plain\n",
    "one/scripts/run.sh": "#!/bin/sh\n",
    "notaskill/readme.md": "no skill\n",
    ".gitkeep": "",
  };

  it("finds only folders with SKILL.md", () => {
    expect(findSkills(tree(files))).toEqual(["one"]);
  });

  it("dry run writes nothing but reports rewrites", () => {
    const source = tree(files);
    const dest = join(mkdtempSync(join(tmpdir(), "skills-dest-")), "skills");
    const opts = { source, dest, dryRun: true, force: false };
    const report = importSkills(opts);
    expect(existsSync(dest)).toBe(false);
    expect(report.imported).toEqual([{ id: "one", files: 3 }]);
    expect(report.rewrites).toHaveLength(1);
    expect(formatImportReport(report, opts).at(-1)).toBe("1 skill(s) would import, 1 rewrite(s), 0 to review");
  });

  it("copies recursively with rewrites, applies the umask to source modes and skips existing without force", () => {
    const source = tree(files);
    chmodSync(join(source, "one/scripts/run.sh"), 0o755);
    const dest = join(mkdtempSync(join(tmpdir(), "skills-dest-")), "skills");
    importSkills({ source, dest, dryRun: false, force: false });
    expect(readFileSync(join(dest, "one/SKILL.md"), "utf8")).toBe("x\nsee ~/.arise/skills/one/ref.md\n");
    expect(readFileSync(join(dest, "one/refs/ref.md"), "utf8")).toBe("plain\n");
    expect(statSync(join(dest, "one/scripts/run.sh")).mode & 0o777).toBe(0o755 & ~process.umask());
    expect(existsSync(join(dest, "notaskill"))).toBe(false);
    const again = importSkills({ source, dest, dryRun: false, force: false });
    expect(again.skipped).toHaveLength(1);
    expect(again.imported).toEqual([]);
    expect(importSkills({ source, dest, dryRun: false, force: true }).imported).toHaveLength(1);
  });

  it("rejects a missing source", () => {
    expect(() => importSkills({ source: "/nope/none", dest: "/tmp/x", dryRun: true, force: false })).toThrow("not a directory");
  });
});

describe("paths", () => {
  it("expands ~ and defaults to ARISE_HOME", () => {
    expect(expandHome("~/x")).toBe(join(homedir(), "x"));
    expect(defaultSkillsDest({ ARISE_HOME: "/h" })).toBe("/h/skills");
    expect(defaultSkillsDest({})).toBe(join(homedir(), ".arise", "skills"));
  });
});
