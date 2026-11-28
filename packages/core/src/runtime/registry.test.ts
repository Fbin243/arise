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
  const registry = new RuntimeRegistry().register(runtime("opencode")).register(runtime("custom"));
  expect(registry.has("opencode")).toBe(true);
  expect(registry.get("custom")?.id).toBe("custom");
  expect(registry.must("opencode").id).toBe("opencode");
  expect(
    registry
      .list()
      .map((r) => r.id)
      .sort(),
  ).toEqual(["custom", "opencode"]);
  expect(registry.get("missing")).toBeUndefined();
  expect(() => registry.must("missing")).toThrow(ConfigError);
});
