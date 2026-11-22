import { describe, expect, it, test } from "bun:test";
import { classifyKey, filterIndexes, matchIndex, placeMenu, stepIndex } from "./dropdown";

describe("stepIndex", () => {
  test("moves and clamps", () => {
    expect(stepIndex("ArrowDown", 0, 3)).toBe(1);
    expect(stepIndex("ArrowDown", 2, 3)).toBe(2);
    expect(stepIndex("ArrowUp", 0, 3)).toBe(0);
    expect(stepIndex("Home", 2, 3)).toBe(0);
    expect(stepIndex("End", 0, 3)).toBe(2);
    expect(stepIndex("x", 1, 3)).toBe(1);
    expect(stepIndex("ArrowDown", 0, 0)).toBe(-1);
  });
});

describe("matchIndex", () => {
  const labels = ["All", "Enabled", "Disabled", "Errors"];
  test("single letter cycles from the next option", () => {
    expect(matchIndex(labels, 0, "e")).toBe(1);
    expect(matchIndex(labels, 1, "e")).toBe(3);
    expect(matchIndex(labels, 3, "e")).toBe(1);
  });
  test("longer query matches from the current option", () => {
    expect(matchIndex(labels, 1, "en")).toBe(1);
    expect(matchIndex(labels, 0, "dis")).toBe(2);
  });
  test("no match", () => {
    expect(matchIndex(labels, 0, "z")).toBe(-1);
    expect(matchIndex(labels, 0, "")).toBe(-1);
  });
});

describe("placeMenu", () => {
  const rect = { top: 100, bottom: 130, left: 20, width: 140 };
  test("opens downward when there is room", () => {
    const p = placeMenu(rect, 800);
    expect(p.top).toBe(134);
    expect(p.bottom).toBeUndefined();
    expect(p.maxHeight).toBe(288);
  });
  test("flips upward near the bottom edge", () => {
    const p = placeMenu({ top: 700, bottom: 730, left: 20, width: 140 }, 760);
    expect(p.bottom).toBe(64);
    expect(p.top).toBeUndefined();
    expect(p.maxHeight).toBe(288);
  });
});

describe("filterIndexes", () => {
  const items = [
    { label: "opus", group: "anthropic" },
    { label: "gpt-x", group: "openai" },
    { label: "sonnet", group: "anthropic" },
  ];
  it("returns everything for an empty query", () => {
    expect(filterIndexes(items, " ")).toEqual([0, 1, 2]);
  });
  it("matches label or group, case-insensitive", () => {
    expect(filterIndexes(items, "GPT")).toEqual([1]);
    expect(filterIndexes(items, "anthropic")).toEqual([0, 2]);
    expect(filterIndexes(items, "zzz")).toEqual([]);
  });
});

describe("classifyKey", () => {
  const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...mods,
  });
  it("opens a closed menu on navigation, enter and space", () => {
    for (const k of ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "]) {
      expect(classifyKey(key(k), { open: false, searchable: false })).toBe("open");
    }
  });
  it("types into the search box or the type-ahead depending on the list size", () => {
    expect(classifyKey(key("a"), { open: false, searchable: true })).toBe("open-query");
    expect(classifyKey(key("a"), { open: false, searchable: false })).toBe("type");
    expect(classifyKey(key("a", { ctrlKey: true }), { open: false, searchable: false })).toBe("none");
    expect(classifyKey(key("F1"), { open: false, searchable: false })).toBe("none");
  });
  it("handles keys on an open menu", () => {
    const open = { open: true, searchable: true };
    expect(classifyKey(key("ArrowUp"), open)).toBe("navigate");
    expect(classifyKey(key("Enter"), open)).toBe("pick");
    expect(classifyKey(key("Escape"), open)).toBe("escape");
    expect(classifyKey(key("Tab"), open)).toBe("tab");
    expect(classifyKey(key("x"), open)).toBe("type");
    expect(classifyKey(key("Shift"), open)).toBe("none");
  });
});
