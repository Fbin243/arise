import { expect, test } from "bun:test";
import { Unsupported, isRaw, minutesText, omit, renameKeys, secondsText, stepRef } from "./normalize-support.js";

test("helpers omit, rename, format durations and wrap unsupported paths", () => {
  expect(isRaw({ a: 1 })).toBe(true);
  expect(omit({ a: 1, b: 2 }, ["b"])).toEqual({ a: 1 });
  const notes: string[] = [];
  expect(renameKeys({ timeoutMin: 3 }, { timeoutMin: "timeout" }, "step s", notes)).toEqual({ timeout: 3 });
  expect(notes[0]).toContain("timeoutMin");
  expect(minutesText(3)).toBe("3m");
  expect(secondsText(30)).toBe("30s");
  expect(stepRef("fix-it")).toBe("steps['fix-it']");
  const err = new Unsupported("nope", ["steps", "r"]);
  expect(err.path).toEqual(["steps", "r"]);
});
