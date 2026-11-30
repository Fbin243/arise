import { expect, test } from "bun:test";
import { TOOL_CLASSES } from "./policy.js";
import { OPENCODE_TOOL_IDS } from "./tool-ids.js";

test("the OpenCode toggle ids cover every classified tool, the wildcard and external_directory", () => {
  expect(Object.keys(TOOL_CLASSES).filter((name) => !OPENCODE_TOOL_IDS.has(name))).toEqual([]);
  expect(OPENCODE_TOOL_IDS.has("*")).toBe(true);
  expect(OPENCODE_TOOL_IDS.has("external_directory")).toBe(true);
  expect(OPENCODE_TOOL_IDS.has("lnt")).toBe(false);
});
