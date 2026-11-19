import { describe, expect, test } from "bun:test";
import { matchesQuery } from "./filter";

describe("matchesQuery", () => {
  test("empty query matches everything", () => {
    expect(matchesQuery("", "a")).toBe(true);
    expect(matchesQuery("   ", null)).toBe(true);
  });

  test("is case-insensitive and searches every field", () => {
    expect(matchesQuery("DEPLOY", "nightly-deploy", null)).toBe(true);
    expect(matchesQuery("prod", "nightly", "run in prod")).toBe(true);
  });

  test("all terms must match", () => {
    expect(matchesQuery("nightly prod", "nightly", "prod")).toBe(true);
    expect(matchesQuery("nightly stage", "nightly", "prod")).toBe(false);
  });

  test("ignores missing fields", () => {
    expect(matchesQuery("x", undefined, null)).toBe(false);
  });
});
