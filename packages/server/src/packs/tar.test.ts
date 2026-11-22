import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { readTar, stripCommonRoot, writeEntries } from "./tar.js";
import { tarOf, tempDir } from "./test-support.js";

describe("tar reader", () => {
  test("reads files, strips the common root and keeps the executable bit", () => {
    const contents = readTar(
      gzipSync(
        tarOf([
          { path: "repo-abc/", type: "5" },
          { path: "repo-abc/a.txt", data: "A" },
          { path: "repo-abc/run.sh", data: "#!/bin/sh", mode: 0o755 },
        ]),
      ),
    );
    const entries = stripCommonRoot(contents.entries);
    expect(entries.map((e) => e.path)).toEqual(["a.txt", "run.sh"]);
    const dest = tempDir();
    writeEntries(entries, join(dest, "out"));
    expect(readFileSync(join(dest, "out", "a.txt"), "utf8")).toBe("A");
    expect((statSync(join(dest, "out", "run.sh")).mode & 0o111) !== 0).toBe(true);
    expect((statSync(join(dest, "out", "a.txt")).mode & 0o111) !== 0).toBe(false);
  });

  test("honours pax paths and the global commit comment", () => {
    const sha = "a".repeat(40);
    const contents = readTar(
      tarOf([
        { path: "g", type: "g", pax: { comment: sha } },
        { path: "short", data: "x", pax: { path: "deep/dir/long-name.txt" } },
      ]),
    );
    expect(contents.comment).toBe(sha);
    expect(contents.entries.map((e) => e.path)).toEqual(["deep/dir/long-name.txt"]);
  });

  test("keeps a single-file archive as is", () => {
    const entries = readTar(tarOf([{ path: "only.txt", data: "x" }])).entries;
    expect(stripCommonRoot(entries).map((e) => e.path)).toEqual(["only.txt"]);
  });

  test.each([
    ["a parent directory", "../evil.txt"],
    ["a nested parent directory", "a/../../evil.txt"],
    ["an absolute path", "/etc/evil"],
    ["a backslash path", "a\\evil"],
    ["unhashed repository metadata", ".git/config"],
    ["repository metadata under a stripped root", "root/.git/hooks/post-checkout"],
    ["case-insensitive repository metadata", "root/.GIT/config"],
  ])("rejects %s", (_label, path) => {
    expect(() => readTar(tarOf([{ path, data: "x" }]))).toThrow(/unsafe|escapes/);
  });

  test("rejects symbolic links, hard links and truncated archives", () => {
    expect(() => readTar(tarOf([{ path: "link", type: "2" }]))).toThrow(/links and devices/);
    expect(() => readTar(tarOf([{ path: "hard", type: "1" }]))).toThrow(/links and devices/);
    expect(() => readTar(tarOf([{ path: "a", data: "x".repeat(2000) }]).subarray(0, 700))).toThrow(/truncated/);
  });

  test("writeEntries refuses a path that leaves the destination", () => {
    const dest = tempDir();
    expect(() => writeEntries([{ path: "../escape.txt", mode: 0o644, data: new Uint8Array() }], join(dest, "out"))).toThrow(/escapes/);
    expect(existsSync(join(dest, "escape.txt"))).toBe(false);
  });
});
