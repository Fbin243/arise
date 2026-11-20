import { expect, test } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { ConfigError } from "../fsm/errors.js";
import { RuntimeRegistry } from "./registry.js";

function runtime(id: string): AgentRuntime {
  return {
    id,
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      yield { type: "done", runId: req.runId };
    },
    async abort() {},
  };
}

test("registers, looks up and lists runtimes", () => {
  const registry = new RuntimeRegistry().register(runtime("opencode")).register(runtime("llm"));
  expect(registry.has("opencode")).toBe(true);
  expect(registry.get("llm")?.id).toBe("llm");
  expect(registry.must("opencode").id).toBe("opencode");
  expect(
    registry
      .list()
      .map((r) => r.id)
      .sort(),
  ).toEqual(["llm", "opencode"]);
  expect(registry.get("missing")).toBeUndefined();
  expect(() => registry.must("missing")).toThrow(ConfigError);
});
