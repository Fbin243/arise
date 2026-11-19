import { describe, expect, test } from "bun:test";
import { pickDirection, stepNav } from "./listNav";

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

describe("pickDirection", () => {
  const box = (left: number, top: number) => ({ left, top, width: 40, height: 20 });
  const grid = [box(0, 0), box(100, 0), box(0, 50), box(100, 50)];
  test("moves along rows and columns", () => {
    expect(pickDirection(grid, 0, "right")).toBe(1);
    expect(pickDirection(grid, 1, "left")).toBe(0);
    expect(pickDirection(grid, 0, "down")).toBe(2);
    expect(pickDirection(grid, 3, "up")).toBe(1);
  });
  test("returns -1 at the edge", () => {
    expect(pickDirection(grid, 0, "left")).toBe(-1);
    expect(pickDirection(grid, 2, "down")).toBe(-1);
  });
  test("ignores controls on other rows when moving sideways", () => {
    expect(pickDirection([box(0, 0), box(100, 50)], 0, "right")).toBe(-1);
  });
});
