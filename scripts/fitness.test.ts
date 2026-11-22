import { describe, expect, it } from "bun:test";
import { gitSymbols, nonBlankLines, pkgOf, textMetrics } from "./fitness.js";

const src = (file: string, text: string) => ({ file, src: text });
const exempt = { basenames: ["index.ts"], files: [] };

describe("fitness metrics", () => {
  it("counts git identifiers and ignores array pushes", () => {
    const counts = gitSymbols([
      src(
        "packages/core/src/a.ts",
        "const x = out.push(1); await workspace.push(dir); commitAll(); const diffStat = rebaseOnto(branchName); worktrees.length; runGit();",
      ),
    ]);
    expect(Object.fromEntries(counts)).toEqual({ push: 1, commit: 1, rebase: 1, branch: 1, worktree: 1, git: 1 });
  });

  it("exempts append-only migration SQL and the v1 normalizer", () => {
    const text = "ALTER TABLE quests RENAME COLUMN worktree TO workdir; push: publish;";
    const counts = gitSymbols([
      src("packages/core/src/migrations.ts", text),
      src("packages/core/src/store/migrations/m99.ts", text),
      src("packages/core/src/registry/normalize.ts", text),
      src("packages/core/src/registry/other.ts", text),
    ]);
    expect(Object.fromEntries(counts)).toEqual({ worktree: 1, push: 1 });
  });

  it("locates casts, swallowed rejections and prepares outside the store", () => {
    const found = textMetrics(
      [
        src("packages/core/src/store/db.ts", "db.prepare(a); x as never;"),
        src("packages/core/src/lifecycle.ts", "db.prepare(a);\ny as never;\nz as unknown as T;\np.catch(() => undefined);"),
        src("packages/core/src/lifecycle.test.ts", "db.prepare(a); y as never;"),
      ],
      exempt,
    );
    expect(found["as-never"]?.map((v) => `${v.file}:${v.line}`)).toEqual([
      "packages/core/src/store/db.ts:1",
      "packages/core/src/lifecycle.ts:2",
    ]);
    expect(found["as-unknown-as"]).toEqual([{ pkg: "core", file: "packages/core/src/lifecycle.ts", line: 3 }]);
    expect(found["catch-undefined"]?.length).toBe(1);
    const swallows = textMetrics(
      [
        src("packages/core/src/a.ts", "p.catch(() => {}); q.catch(() => null); r.catch(() => void 0); try {} catch {} try {} catch (e) {}"),
        src("packages/core/src/a.test.ts", "p.catch(() => {});"),
      ],
      exempt,
    );
    expect(swallows["catch-undefined"]?.map((v) => v.line).sort()).toEqual([1, 1, 1, 1, 1]);
    const reporters = textMetrics(
      [
        src("packages/core/src/a.ts", "ignoreFailure(p, (message) => { void message; }); fallbackValue(p, 0, (err) => void err);"),
        src("packages/core/src/b.ts", "function silent(message: string): void { void message; }"),
        src("packages/core/src/c.ts", "ignoreFailure(p, (message) => { log.warn(message); });"),
      ],
      exempt,
    );
    expect(reporters["catch-undefined"]?.map((v) => v.file).sort()).toEqual([
      "packages/core/src/a.ts",
      "packages/core/src/a.ts",
      "packages/core/src/b.ts",
    ]);
    expect(found["db-prepare-outside-store"]?.length).toBe(1);
  });

  it("reports oversized core files and sources without a test", () => {
    const big = Array.from({ length: 501 }, (_, i) => `const a${i} = ${i};`).join("\n");
    const atLimit = Array.from({ length: 500 }, (_, i) => `const a${i} = ${i};`).join("\n");
    const found = textMetrics(
      [
        src("packages/core/src/big.ts", big),
        src("packages/core/src/ok.ts", "x"),
        src("packages/core/src/ok.test.ts", "y"),
        src("packages/core/src/limit.ts", atLimit),
        src("packages/core/src/limit.test.ts", "y"),
        src("packages/server/src/limit.ts", atLimit),
        src("packages/server/src/limit.test.ts", "y"),
        src("packages/cli/src/big.ts", big),
      ],
      exempt,
    );
    expect(found["file-lines"]).toEqual([{ pkg: "core", file: "packages/core/src/big.ts", line: 1 }]);
    expect(found["missing-test"]?.map((v) => v.file)).toEqual(["packages/core/src/big.ts"]);
  });

  it("derives packages and non blank lines", () => {
    expect(pkgOf("packages/sdk/src/a.ts")).toBe("sdk");
    expect(pkgOf("tests/harness.ts")).toBe("tests");
    expect(nonBlankLines("a\n\n  \nb\n")).toBe(2);
  });
});
