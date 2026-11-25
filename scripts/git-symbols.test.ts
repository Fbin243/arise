import { describe, expect, it } from "bun:test";
import { gitSymbolHits } from "./git-symbols.js";

const terms = (file: string, text: string): string[] => gitSymbolHits(file, text).map((hit) => hit.term);

describe("gitSymbolHits", () => {
  it("finds git identifiers and ignores array pushes", () => {
    const text =
      "const x = out.push(1); await workspace.push(dir); commitAll(); const diffStat = rebaseOnto(branchName); worktrees.length; runGit();";
    expect(terms("packages/core/src/a.ts", text)).toEqual(["push", "commit", "rebase", "branch", "worktree", "git"]);
  });

  it("reports the line of each hit", () => {
    expect(gitSymbolHits("packages/sdk/src/a.ts", "a;\nrunGit();")).toEqual([{ term: "git", line: 2 }]);
  });

  it("exempts only append-only migration SQL", () => {
    const text = "ALTER TABLE quests RENAME COLUMN worktree TO workdir; push: publish;";
    expect(terms("packages/core/src/migrations.ts", text)).toEqual([]);
    expect(terms("packages/core/src/store/migrations/m99.ts", text)).toEqual([]);
    expect(terms("packages/core/src/registry/other.ts", text)).toEqual(["worktree", "push"]);
  });
});
