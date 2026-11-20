import { describe, expect, it } from "bun:test";
import { gitSymbols, metrics } from "./fitness.js";

const src = (file: string, text: string) => ({ file, src: text });

describe("fitness metrics", () => {
  it("counts git identifiers and ignores array pushes", () => {
    const counts = gitSymbols([
      src(
        "packages/core/src/a.ts",
        "const x = out.push(1); await workspace.push(dir); commitAll(); const diffStat = rebaseOnto(branchName); worktrees.length;",
      ),
    ]);
    expect(Object.fromEntries(counts)).toEqual({ push: 1, commitAll: 1, diff: 1, rebase: 1, branch: 1, worktree: 1 });
  });

  it("counts casts, swallowed rejections and prepares outside the store", () => {
    const found = metrics([
      src("packages/core/src/store/db.ts", "db.prepare(a); x as never;"),
      src("packages/core/src/lifecycle.ts", "db.prepare(a); y as never; z as unknown as T; p.catch(() => undefined);"),
      src("packages/core/src/lifecycle.test.ts", "db.prepare(a); y as never;"),
    ]);
    const byName = Object.fromEntries(found.map((m) => [m.name, m.total]));
    expect(byName["`as never` casts"]).toBe(2);
    expect(byName["`as unknown as` casts"]).toBe(1);
    expect(byName["`.catch(() => undefined)`"]).toBe(1);
    expect(byName["db.prepare outside store"]).toBe(1);
  });
});
