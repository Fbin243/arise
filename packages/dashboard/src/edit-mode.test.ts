import { describe, expect, test } from "bun:test";
import { leavesField } from "./edit-mode";

describe("leavesField", () => {
  test("Ctrl+C leaves a field without selection", () => {
    expect(leavesField("ctrl+c", false)).toBe(true);
  });
  test("Ctrl+C copies when text is selected", () => {
    expect(leavesField("ctrl+c", true)).toBe(false);
  });
  test("other keys never leave", () => {
    expect(leavesField("Enter", false)).toBe(false);
    expect(leavesField(null, false)).toBe(false);
  });
});
