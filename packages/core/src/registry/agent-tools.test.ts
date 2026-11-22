import { expect, test } from "bun:test";
import { foldAgentTools } from "./agent-tools.js";

test("folds top-level tools and array tools into an opencode map", () => {
  expect(foldAgentTools({ tools: ["search"] })).toEqual({
    raw: { runtimeOptions: { opencode: { tools: { search: true } } } },
    notes: [
      "tools is deprecated, use runtimeOptions.opencode.tools (run `arise migrate-config` to rewrite it)",
      "runtimeOptions.opencode.tools as an array is deprecated, use a map like { bash: false } (run `arise migrate-config` to rewrite it)",
    ],
  });
  expect(foldAgentTools({ runtimeOptions: { opencode: { tools: { bash: false } } } }).raw).toEqual({
    runtimeOptions: { opencode: { tools: { bash: false } } },
  });
  expect(foldAgentTools({ id: "a" })).toEqual({ raw: { id: "a" }, notes: [] });
});
