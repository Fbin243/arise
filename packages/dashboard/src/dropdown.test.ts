import { describe, expect, it, test } from "bun:test";
import { classifyKey, filterIndexes, matchIndex, placeMenu, revealMenuOption, stepIndex } from "./dropdown";
import { Window } from "happy-dom";

describe("stepIndex", () => {
  test("moves and clamps", () => {
    expect(stepIndex("ArrowDown", 0, 3)).toBe(1);
    expect(stepIndex("ArrowDown", 2, 3)).toBe(2);
    expect(stepIndex("ArrowUp", 0, 3)).toBe(0);
    expect(stepIndex("Home", 2, 3)).toBe(0);
    expect(stepIndex("End", 0, 3)).toBe(2);
    expect(stepIndex("x", 1, 3)).toBe(1);
    expect(stepIndex("ArrowDown", 0, 0)).toBe(-1);
    expect(stepIndex("j", 0, 3)).toBe(1);
    expect(stepIndex("k", 2, 3)).toBe(1);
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
  test("menu bounds stay inside narrow and short viewports without creating document overflow", () => {
    const p = placeMenu({ top: 20, bottom: 45, left: 350, width: 400 }, 70, 390);
    expect(p.left).toBe(8);
    expect(p.minWidth).toBe(374);
    expect(p.maxHeight).toBe(13);
    expect(placeMenu({ top: 0, bottom: 60, left: -20, width: 100 }, 60, 80).maxHeight).toBe(0);
  });
});

test("keyboard navigation scrolls only the menu, never its page ancestors", async () => {
  const window = new Window();
  try {
    const menu = window.document.createElement("div");
    const option = window.document.createElement("div");
    menu.getBoundingClientRect = () => new window.DOMRect(0, 100, 100, 100);
    option.getBoundingClientRect = () => new window.DOMRect(0, 220, 100, 20);
    revealMenuOption(menu, option);
    expect(menu.scrollTop).toBe(40);
    option.getBoundingClientRect = () => new window.DOMRect(0, 80, 100, 20);
    revealMenuOption(menu, option);
    expect(menu.scrollTop).toBe(20);
    option.getBoundingClientRect = () => new window.DOMRect(0, 120, 100, 20);
    revealMenuOption(menu, option);
    expect(menu.scrollTop).toBe(20);
    expect(window.document.documentElement.scrollTop).toBe(0);
  } finally {
    await window.happyDOM.close();
  }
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
    for (const k of ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "j", "k", "l"]) {
      expect(classifyKey(key(k), { open: false, searchable: false })).toBe("open");
    }
  });
  it("types into the search box or the type-ahead depending on the list size", () => {
    expect(classifyKey(key("a"), { open: false, searchable: true })).toBe("open-query");
    expect(classifyKey(key("a"), { open: false, searchable: false })).toBe("type");
    expect(classifyKey(key("a", { ctrlKey: true }), { open: false, searchable: false })).toBe("none");
    expect(classifyKey(key("F1"), { open: false, searchable: false })).toBe("none");
    expect(classifyKey(key("h"), { open: false, searchable: true })).toBe("none");
    expect(classifyKey(key("l", { metaKey: true }), { open: false, searchable: true })).toBe("none");
  });
  it("handles keys on an open menu", () => {
    const open = { open: true, searchable: true };
    expect(classifyKey(key("ArrowUp"), open)).toBe("navigate");
    expect(classifyKey(key("Enter"), open)).toBe("pick");
    expect(classifyKey(key("Escape"), open)).toBe("escape");
    expect(classifyKey(key("Tab"), open)).toBe("tab");
    expect(classifyKey(key("x"), open)).toBe("type");
    expect(classifyKey(key("Shift"), open)).toBe("none");
    expect(classifyKey(key("j"), open)).toBe("navigate");
    expect(classifyKey(key("k"), open)).toBe("navigate");
    expect(classifyKey(key("l"), open)).toBe("pick");
    expect(classifyKey(key("h"), open)).toBe("escape");
  });
});
