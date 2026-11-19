import { describe, expect, test } from "bun:test";
import { editKey, isTextKind } from "./editMode";

describe("editKey", () => {
  test("Enter starts editing only while navigating", () => {
    expect(editKey("navigate", "Enter", false)).toBe("start");
    expect(editKey("edit", "Enter", false)).toBeNull();
  });

  test("Escape and Ctrl+C leave edit mode", () => {
    expect(editKey("edit", "Escape", false)).toBe("stop");
    expect(editKey("edit", "ctrl+c", false)).toBe("stop");
  });

  test("Ctrl+C keeps copying when text is selected", () => {
    expect(editKey("edit", "ctrl+c", true)).toBeNull();
  });

  test("navigate mode ignores other keys", () => {
    expect(editKey("navigate", "Escape", false)).toBeNull();
    expect(editKey("navigate", "j", false)).toBeNull();
  });
});

describe("isTextKind", () => {
  test("text-like fields only", () => {
    expect(isTextKind("INPUT", "text")).toBe(true);
    expect(isTextKind("input", "search")).toBe(true);
    expect(isTextKind("TEXTAREA", "")).toBe(true);
    expect(isTextKind("INPUT", "checkbox")).toBe(false);
    expect(isTextKind("INPUT", "radio")).toBe(false);
    expect(isTextKind("BUTTON", "")).toBe(false);
  });
});
