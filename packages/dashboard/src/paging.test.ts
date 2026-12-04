import { describe, expect, test } from "bun:test";
import { clampPage, pageCount, pageItems, pageTokens, parsePage, sliceOf } from "./paging";

describe("paging", () => {
  test("pageCount is at least one", () => {
    expect(pageCount(0, 10)).toBe(1);
    expect(pageCount(10, 10)).toBe(1);
    expect(pageCount(11, 10)).toBe(2);
  });

  test("clampPage keeps the page in range", () => {
    expect(clampPage(0, 25, 10)).toBe(1);
    expect(clampPage(9, 25, 10)).toBe(3);
    expect(clampPage(Number.NaN, 25, 10)).toBe(1);
  });

  test("sliceOf reports the visible range", () => {
    expect(sliceOf(2, 25, 10)).toEqual({ page: 2, pages: 3, from: 11, to: 20, total: 25 });
    expect(sliceOf(3, 25, 10)).toEqual({ page: 3, pages: 3, from: 21, to: 25, total: 25 });
    expect(sliceOf(1, 0, 10)).toEqual({ page: 1, pages: 1, from: 0, to: 0, total: 0 });
  });

  test("pageItems slices and clamps", () => {
    const items = Array.from({ length: 25 }, (_, i) => i);
    expect(pageItems(items, 2, 10)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(pageItems(items, 99, 10)).toEqual([20, 21, 22, 23, 24]);
  });

  test("pageTokens keeps two pages at each end and the current page", () => {
    expect(pageTokens(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageTokens(1, 20)).toEqual([1, 2, "gap-start", 19, 20]);
    expect(pageTokens(10, 20)).toEqual([1, 2, "gap-start", 10, "gap-end", 19, 20]);
    expect(pageTokens(3, 20)).toEqual([1, 2, 3, "gap-start", 19, 20]);
    expect(pageTokens(20, 20)).toEqual([1, 2, "gap-start", 19, 20]);
    expect(pageTokens(3, 6)).toEqual([1, 2, 3, "gap-start", 5, 6]);
  });

  test("parsePage clamps typed pages and rejects junk", () => {
    expect(parsePage("7", 20)).toBe(7);
    expect(parsePage(" 99 ", 20)).toBe(20);
    expect(parsePage("0", 20)).toBe(1);
    expect(parsePage("", 20)).toBeNull();
    expect(parsePage("2.5", 20)).toBeNull();
    expect(parsePage("abc", 20)).toBeNull();
  });
});
