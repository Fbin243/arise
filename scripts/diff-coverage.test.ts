import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { addedLines, coverageBase, isMeasured, measureDiff } from "./diff-coverage.js";
import { parseLcov } from "./lcov.js";

const diff = [
  "+++ b/packages/core/src/a.ts",
  "@@ -1,2 +1,3 @@",
  "@@ -9 +10 @@",
  "@@ -20,2 +30,0 @@",
  "+++ b/packages/server/src/s.ts",
  "@@ -0,0 +1,2 @@",
  "+++ /dev/null",
].join("\n");

function repository(): { root: string; run: (args: string[]) => string } {
  const root = mkdtempSync(join(tmpdir(), "arise-coverage-base-"));
  const run = (args: string[]): string => {
    const result = Bun.spawnSync(
      ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, env: { HOME: root, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" } },
    );
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
  };
  run(["init", "--template=", "-b", "feature"]);
  run(["commit", "--allow-empty", "-m", "fixture"]);
  return { root, run };
}

describe("coverageBase", () => {
  it("fails closed without a main ref instead of silently skipping coverage", () => {
    const { root } = repository();
    try {
      expect(() => coverageBase(root)).toThrow("main ref missing");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("uses fetched origin/main without a local main and prefers it over stale local main", () => {
    const { root, run } = repository();
    try {
      const old = run(["rev-parse", "HEAD"]);
      run(["commit", "--allow-empty", "-m", "next"]);
      const current = run(["rev-parse", "HEAD"]);
      run(["update-ref", "refs/remotes/origin/main", current]);
      expect(coverageBase(root)).toBe(current);
      run(["branch", "main", old]);
      expect(coverageBase(root)).toBe(current);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports local main offline and refuses unrelated history", () => {
    const { root, run } = repository();
    try {
      const original = run(["rev-parse", "HEAD"]);
      run(["branch", "main", original]);
      expect(coverageBase(root)).toBe(original);
      run(["checkout", "--orphan", "unrelated"]);
      run(["commit", "--allow-empty", "-m", "unrelated"]);
      expect(() => coverageBase(root)).toThrow("no merge base");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads the tested main revision from a depth-two CI checkout", () => {
    const { root, run } = repository();
    try {
      run(["branch", "main"]);
      writeFileSync(join(root, "fixture.txt"), "feature\n");
      run(["add", "fixture.txt"]);
      run(["commit", "-m", "feature"]);
      run(["checkout", "main"]);
      run(["commit", "--allow-empty", "-m", "main"]);
      const base = run(["rev-parse", "HEAD"]);
      run(["merge", "--no-ff", "--no-edit", "feature"]);
      const checkout = join(root, "checkout");
      run(["clone", "--depth=2", "--branch=main", pathToFileURL(root).href, checkout]);

      expect(run(["-C", checkout, "rev-parse", "--is-shallow-repository"])).toBe("true");
      run(["-C", checkout, "update-ref", "refs/remotes/origin/main", "HEAD^1"]);
      expect(coverageBase(checkout)).toBe(base);
      expect(run(["-C", checkout, "diff", "--name-only", coverageBase(checkout), "HEAD"])).toBe("fixture.txt");

      run(["-C", checkout, "update-ref", "refs/remotes/origin/main", "HEAD"]);
      expect(coverageBase(checkout)).toBe(run(["rev-parse", "HEAD"]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("addedLines", () => {
  it("expands hunks of the new file", () => {
    const added = addedLines(diff);
    expect(added.get("packages/core/src/a.ts")).toEqual([1, 2, 3, 10]);
    expect(added.get("packages/server/src/s.ts")).toEqual([1, 2]);
  });
});

describe("measureDiff", () => {
  const coverage = parseLcov(
    [
      "SF:packages/core/src/a.ts",
      "DA:1,1",
      "DA:2,0",
      "DA:10,4",
      "end_of_record",
      "SF:packages/server/src/s.ts",
      "DA:1,1",
      "end_of_record",
    ].join("\n"),
  );

  it("splits strict and loose buckets and ignores non executable lines", () => {
    const result = measureDiff(addedLines(diff), coverage, () => false);
    expect(result.strict).toEqual({ hit: 2, total: 3 });
    expect(result.loose).toEqual({ hit: 1, total: 1 });
    expect(result.uncovered).toEqual([{ file: "packages/core/src/a.ts", line: 2 }]);
  });

  it("measures only typescript package sources", () => {
    expect(isMeasured("packages/core/src/a.ts")).toBe(true);
    expect(isMeasured("packages/core/src/a.test.ts")).toBe(false);
    expect(isMeasured("packages/dashboard/src/a.ts")).toBe(false);
    expect(isMeasured("packages/server/src/a.tsx")).toBe(false);
    expect(isMeasured("scripts/a.ts")).toBe(false);
  });
});
