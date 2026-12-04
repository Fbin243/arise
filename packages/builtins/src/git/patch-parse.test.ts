import { describe, expect, it } from "bun:test";
import { parsePatch, selectedPatch } from "./patch-parse.js";

const PATCH = [
  "diff --git a/f.txt b/f.txt",
  "index 1111111..2222222 100644",
  "--- a/f.txt",
  "+++ b/f.txt",
  "@@ -1,3 +1,3 @@ fn",
  " a",
  "-b",
  "+B",
  " c",
  "@@ -10 +10,2 @@",
  " j",
  "+k",
  "\\ No newline at end of file",
  "",
].join("\n");

describe("parsePatch", () => {
  it("numbers lines and gives stable hunk ids", () => {
    const parsed = parsePatch(PATCH, 100);
    expect(parsed.binary).toBe(false);
    expect(parsed.hunks).toHaveLength(2);
    const [first, second] = parsed.hunks.map((h) => h.hunk);
    expect(first?.lines.map((l) => [l.kind, l.old, l.new])).toEqual([
      ["context", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
      ["context", 3, 3],
    ]);
    expect(second?.oldLines).toBe(1);
    expect(second?.newLines).toBe(2);
    expect(second?.lines.at(-1)?.kind).toBe("meta");
    expect(first?.id).toBe(parsePatch(PATCH, 100).hunks[0]?.hunk.id ?? "");
    expect(first?.id).not.toBe(second?.id);
  });

  it("marks binary patches and truncates long ones", () => {
    expect(parsePatch("diff --git a/x b/x\nBinary files a/x and b/x differ\n", 10).binary).toBe(true);
    const cut = parsePatch(PATCH, 2);
    expect(cut.truncated).toBe(true);
    expect(cut.hunks[0]?.raw).toHaveLength(2);
  });

  it("builds a patch from chosen hunks with a plain header", () => {
    const parsed = parsePatch(PATCH, 100);
    const second = parsed.hunks[1];
    const text = second ? selectedPatch(parsed, "f.txt", [second]) : "";
    expect(text.startsWith("diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -10 +10,2 @@\n")).toBe(true);
    const created = parsePatch("diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+x\n", 10);
    const only = created.hunks[0];
    expect(only ? selectedPatch(created, "n", [only]) : "").toContain("--- /dev/null");
  });
});
