import { expect, test } from "bun:test";
import { syncJsonDraft } from "./json-draft";

test("server refresh updates pristine config but never overwrites a dirty draft", () => {
  expect(syncJsonDraft({ base: "old", text: "old" }, "new")).toEqual({ base: "new", text: "new" });
  const dirty = { base: "old", text: "my draft" };
  expect(syncJsonDraft(dirty, "new")).toBe(dirty);
  expect(syncJsonDraft(dirty, "my draft")).toEqual({ base: "my draft", text: "my draft" });
  expect(syncJsonDraft(dirty, "old")).toBe(dirty);
});

test("acknowledgment skips the previous cached value and preserves edits made before the refetch", () => {
  const saved = { base: "saved", text: "saved", awaiting: "old" };
  expect(syncJsonDraft(saved, "old")).toBe(saved);
  expect(syncJsonDraft(saved, "saved")).toEqual({ base: "saved", text: "saved" });
  expect(syncJsonDraft(saved, "normalized")).toEqual({ base: "normalized", text: "normalized" });
  const edited = { ...saved, text: "edited" };
  expect(syncJsonDraft(edited, "old")).toBe(edited);
  expect(syncJsonDraft(edited, "saved")).toEqual({ base: "saved", text: "edited" });
});
