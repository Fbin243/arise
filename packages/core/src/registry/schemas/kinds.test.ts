import { expect, test } from "bun:test";
import { AgentSchema } from "./agent.js";
import { CONCEPTS, REGISTRY_KINDS, lowerEntry } from "./kinds.js";

test("concepts include the six extension points and not a pack kind", () => {
  const extensionPoints = ["watchers", "webhooks", "actions", "runtimes", "guardrails", "channels"] as const;
  for (const name of extensionPoints) {
    expect(CONCEPTS).toContain(name);
  }
  expect(CONCEPTS).not.toContain("packs");
  expect(REGISTRY_KINDS).toContain("agents");
  expect(lowerEntry("agents", AgentSchema.parse({ model: "p/m" }), "a").id).toBe("a");
});
