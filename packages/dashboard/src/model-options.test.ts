import { expect, test } from "bun:test";
import { groupModels } from "./model-options";

test("model options keep provider groups sorted and preserve nested model ids", () => {
  expect(groupModels(["z/model", "a/deep/model", "local", "a/second"])).toEqual([
    ["a", ["a/deep/model", "a/second"]],
    ["other", ["local"]],
    ["z", ["z/model"]],
  ]);
  expect(groupModels([])).toEqual([]);
});

test("model families merge visually without rewriting actual runtime references", () => {
  expect(groupModels(["claude-agent/sonnet", "anthropic/sonnet", "google-vertex/gemini", "google/gemini", "opencode-go/kimi", "opencode/kimi"])).toEqual([
    ["anthropic", ["claude-agent/sonnet", "anthropic/sonnet"]],
    ["google", ["google-vertex/gemini", "google/gemini"]],
    ["opencode", ["opencode-go/kimi", "opencode/kimi"]],
  ]);
});
