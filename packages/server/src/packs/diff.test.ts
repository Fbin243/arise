import { describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { diffPacks, unifiedDiff } from "./diff.js";
import { tempDir, writeTree } from "./test-support.js";

describe("pack diff", () => {
  test("shows changed lines with context", () => {
    const diff = unifiedDiff(
      ["a", "b", "c", "d", "e", "f", "g", "h", "i"].join("\n"),
      ["a", "b", "c", "d", "E", "f", "g", "h", "i"].join("\n"),
    );
    expect(diff).toContain("-e");
    expect(diff).toContain("+E");
    expect(unifiedDiff("", "x\n")).toBe("+x");
    expect(unifiedDiff("x\n", "")).toBe("-x");
    expect(unifiedDiff("a\n".repeat(1500), "b\n".repeat(1500))).toContain("diff omitted");
    expect(
      unifiedDiff(
        ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"].join("\n"),
        ["1", "X", "3", "4", "5", "6", "7", "8", "9", "10", "11", "Y"].join("\n"),
      ),
    ).toContain("@@");
  });

  test("classifies manifest, script and config changes and mode changes", () => {
    const before = tempDir();
    const after = tempDir();
    writeTree(before, {
      "arise-pack.yaml": "version: 1.0.0\n",
      "scripts/a.py": "print(1)\n",
      "agents/x.yaml": "name: x\n",
      "gone.txt": "bye\n",
      "scripts/m.sh": "echo\n",
    });
    writeTree(after, {
      "arise-pack.yaml": "version: 1.1.0\n",
      "scripts/a.py": "print(2)\n",
      "agents/x.yaml": "name: x\n",
      "agents/new.yaml": "name: n\n",
      "scripts/m.sh": "echo\n",
    });
    chmodSync(join(after, "scripts", "m.sh"), 0o755);
    const changes = diffPacks(before, after);
    expect(changes.map((c) => [c.path, c.status, c.kind])).toEqual([
      ["agents/new.yaml", "added", "config"],
      ["arise-pack.yaml", "modified", "manifest"],
      ["gone.txt", "removed", "config"],
      ["scripts/a.py", "modified", "script"],
      ["scripts/m.sh", "modified", "script"],
    ]);
    expect(changes.find((c) => c.path === "arise-pack.yaml")?.diff).toContain("+version: 1.1.0");
    expect(changes.find((c) => c.path === "scripts/m.sh")?.diff).toContain("mode changed");
  });
});
