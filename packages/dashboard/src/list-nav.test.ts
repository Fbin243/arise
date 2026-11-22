import { describe, expect, test } from "bun:test";
import { stepNav } from "./list-nav";

describe("stepNav", () => {
  test("empty list has no target", () => {
    expect(stepNav(0, -1, 1)).toBe(-1);
  });
  test("starts at the edge matching the direction", () => {
    expect(stepNav(5, -1, 1)).toBe(0);
    expect(stepNav(5, -1, -1)).toBe(4);
  });
  test("moves and clamps without wrapping", () => {
    expect(stepNav(5, 1, 1)).toBe(2);
    expect(stepNav(5, 4, 1)).toBe(4);
    expect(stepNav(5, 0, -1)).toBe(0);
  });
});
