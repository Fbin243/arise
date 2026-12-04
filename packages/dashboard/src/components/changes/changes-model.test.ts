import { describe, expect, it } from "bun:test";
import { conflictOf, doneOf, type DiffHunk, type DiffLine, type FileChange, type TreeEntry } from "../../workdir-api";
import { diffStats, splitRows, splitText, unifiedRows, unifiedText } from "./diff-rows";
import { browseRows, changedRows, rollupsOf } from "./tree-model";

function change(path: string, added = 1, deleted = 0, kind: FileChange["kind"] = "modified"): FileChange {
  return { path, from: null, kind, state: "pending", added, deleted, binary: false };
}

function entry(path: string, type: TreeEntry["type"] = "file"): TreeEntry {
  return { name: path.slice(path.lastIndexOf("/") + 1), path, type, size: 1, ignored: false };
}

function line(kind: DiffLine["kind"], text: string): DiffLine {
  return { kind, text, old: kind === "add" ? null : 1, new: kind === "del" ? null : 1 };
}

function hunk(id: string, lines: DiffLine[]): DiffHunk {
  return { id, header: `@@ ${id} @@`, oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines };
}

describe("tree model", () => {
  const files = [change("src/b.ts", 2, 1), change("src/lib/a.ts", 3, 0), change("README.md", 1, 1, "added")];

  it("rolls stats up to every folder and the root", () => {
    const rollups = rollupsOf(files);
    expect(rollups.get("")).toEqual({ files: 3, added: 6, deleted: 2 });
    expect(rollups.get("src")).toEqual({ files: 2, added: 5, deleted: 1 });
    expect(rollups.get("src/lib")).toEqual({ files: 1, added: 3, deleted: 0 });
  });

  it("nests changed files with folders first and honours collapsed folders", () => {
    expect(changedRows(files, new Set()).map((row) => `${row.depth}:${row.path}`)).toEqual([
      "0:src", "1:src/lib", "2:src/lib/a.ts", "1:src/b.ts", "0:README.md",
    ]);
    const collapsed = changedRows(files, new Set(["src"]));
    expect(collapsed.map((row) => row.path)).toEqual(["src", "README.md"]);
    expect(collapsed[0]?.open).toBe(false);
    expect(collapsed[0]?.rollup?.files).toBe(2);
  });

  it("merges listings with deleted files and folders that only exist in the changes", () => {
    const gone = [change("old.txt", 0, 4, "deleted"), change("gone/x.ts", 0, 2, "deleted"), change("src/b.ts")];
    const listings = new Map([["", [entry("src", "dir"), entry("z.txt")]], ["src", [entry("src/b.ts")]]]);
    const rows = browseRows({ listings, expanded: new Set(["src", "gone"]), files: gone });
    expect(rows.map((row) => `${row.depth}:${row.path}`)).toEqual([
      "0:gone", "1:gone/x.ts", "0:src", "1:src/b.ts", "0:old.txt", "0:z.txt",
    ]);
    expect(rows.find((row) => row.path === "old.txt")?.change?.kind).toBe("deleted");
    expect(rows.find((row) => row.path === "z.txt")?.change).toBeNull();
  });
});

describe("diff rows", () => {
  const hunks = [
    hunk("h1", [line("context", "a"), line("del", "b"), line("del", "c"), line("add", "B"), line("context", "d")]),
    hunk("h2", [line("add", "x"), line("del", "y")]),
  ];

  it("flattens hunks into unified rows", () => {
    const rows = unifiedRows(hunks);
    expect(rows.map(unifiedText)).toEqual(["@@ h1 @@", "a", "b", "c", "B", "d", "@@ h2 @@", "x", "y"]);
  });

  it("pairs deletions with additions for the split view", () => {
    const rows = splitRows(hunks);
    const pairs = rows.map((row) => (row.kind === "hunk" ? row.hunk.id : `${row.left?.text ?? "-"}|${row.right?.text ?? "-"}`));
    expect(pairs).toEqual(["h1", "a|a", "b|B", "c|-", "d|d", "h2", "-|x", "y|-"]);
    expect(rows.map(splitText)).toContain("b\nB");
    expect(diffStats(hunks)).toEqual({ added: 2, deleted: 3 });
  });
});

describe("restore results", () => {
  it("maps conflict bodies to outcomes", () => {
    expect(conflictOf({ needsPause: true, error: "busy" })).toEqual({ kind: "pause", message: "busy" });
    expect(conflictOf({ needsConfirm: true, deletes: ["a"] })).toEqual({ kind: "confirm", deletes: ["a"] });
    expect(conflictOf({ stale: true, error: "moved" })).toEqual({ kind: "stale", message: "moved" });
    expect(conflictOf({ conflict: true, error: "no" })).toEqual({ kind: "conflict", message: "no" });
    expect(conflictOf(null).kind).toBe("conflict");
  });

  it("reads revert and undo successes", () => {
    expect(doneOf({ ok: true, snapshot: "s1", paths: ["a"] })).toEqual({ kind: "done", snapshot: "s1", paths: ["a"] });
    expect(doneOf({ ok: true, snapshot: { id: "s2", at: 1, paths: ["b"] } })).toEqual({ kind: "done", snapshot: "s2", paths: ["b"] });
    expect(doneOf("x")).toEqual({ kind: "done", snapshot: "", paths: [] });
  });
});
