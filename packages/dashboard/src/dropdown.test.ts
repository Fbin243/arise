import { describe, expect, test } from "bun:test";
import { matchIndex, placeMenu, stepIndex } from "./dropdown";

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
