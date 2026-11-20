import { describe, expect, it } from "bun:test";
import { formatWorktreeList, parseWorktreeList } from "./worktree-format.js";

describe("worktree list text", () => {
  it("round-trips through format and parse", () => {
    const text = formatWorktreeList([
      { dir: "/wt/repo/arise_a", branch: "arise/a", head: "1", current: true, usedBy: null },
      { dir: "/wt/repo/arise_b", branch: "arise/b", head: "2", current: false, usedBy: "12345678-aaaa" },
      { dir: "/wt/repo/arise_c", branch: "arise/c", head: "3", current: false, usedBy: null },
    ]);
    expect(text).toContain("1. * arise_a (arise/a)");
    expect(text).toContain("(used by 12345678)");
    expect(parseWorktreeList(text)).toEqual([
      { index: 0, current: true, name: "arise_a", branch: "arise/a", usedBy: null },
      { index: 1, current: false, name: "arise_b", branch: "arise/b", usedBy: "12345678" },
      { index: 2, current: false, name: "arise_c", branch: "arise/c", usedBy: null },
    ]);
  });
  it("handles empty lists and unrelated lines", () => {
    expect(formatWorktreeList([])).toBe("no worktrees");
    expect(parseWorktreeList("no worktrees")).toEqual([]);
  });
});
