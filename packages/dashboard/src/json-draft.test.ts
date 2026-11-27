import { expect, test } from "bun:test";
import { syncJsonDraft } from "./json-draft";

test("server refresh updates pristine config but never overwrites a dirty draft", () => {
  expect(syncJsonDraft({ base: "old", text: "old" }, "new")).toEqual({ base: "new", text: "new" });
  const dirty = { base: "old", text: "my draft" };
  expect(syncJsonDraft(dirty, "new")).toBe(dirty);
  expect(syncJsonDraft(dirty, "my draft")).toEqual({ base: "my draft", text: "my draft" });
  expect(syncJsonDraft(dirty, "old")).toBe(dirty);
});
