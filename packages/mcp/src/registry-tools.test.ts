import { describe, expect, it } from "bun:test";
import { REGISTRY_KINDS } from "./registry-tools.js";
import { setup } from "./test-fixture.js";

describe("MCP registry HTTP fidelity", () => {
  it.each(REGISTRY_KINDS)("gets and saves full scoped %s entries", async (kind) => {
    const { client, calls } = await setup({ options: { approve: async () => true } });
    try {
      const id = "namespace/item:%2F";
      await client.callTool({ name: "arise_registry_get", arguments: { kind, id, repo: "repo one" } });
      expect(calls.at(-1)?.url.pathname).toBe(`/api/${kind}/namespace%2Fitem%3A%252F`);
      expect(calls.at(-1)?.url.searchParams.get("repo")).toBe("repo one");
      expect(calls.at(-1)?.authorization).toBe("Bearer fixture-token");
      expect(calls.at(-1)?.redirect).toBe("error");
      const saved = await client.callTool({
        name: "arise_registry_save",
        arguments: { kind, id, scope: "project", repo: "repo one", value: { enabled: false, custom: { x: 42 } } },
      });
      expect(saved.isError).not.toBe(true);
      expect(calls.at(-1)?.method).toBe("PUT");
      expect(calls.at(-1)?.body).toEqual({ value: { enabled: false, custom: { x: 42 } } });
      expect(calls.at(-1)?.url.searchParams.get("scope")).toBe("project");
    } finally {
      await client.close();
    }
  });

  it("preserves test input bodies, pipeline facts and full accepted IDs", async () => {
    const { client, calls } = await setup({ options: { approve: async () => true } });
    try {
      await client.callTool({
        name: "arise_registry_test",
        arguments: { kind: "tools", id: "t", repo: "r", input: { args: ["one"], input: { nested: true } } },
      });
      expect(calls.at(-1)?.body).toEqual({ args: ["one"], input: { nested: true } });
      expect(calls.at(-1)?.url.searchParams.get("repo")).toBe("r");
      const result = await client.callTool({
        name: "arise_pipeline_run",
        arguments: { id: "p", repo: "r", prompt: "run", facts: { x: 1 } },
      });
      expect(calls.at(-1)?.body).toEqual({ repo: "r", prompt: "run", facts: { x: 1 } });
      expect(result.structuredContent).toMatchObject({ data: { id: "accepted-full-quest-id" } });
    } finally {
      await client.close();
    }
  });

  it("preserves operational aliases but never silently discards scoped cron/webhook reads", async () => {
    const { client, calls } = await setup();
    try {
      await client.callTool({ name: "arise_registry_list", arguments: { kind: "cron" } });
      expect(calls.at(-1)?.url.pathname).toBe("/api/cron");
      expect((await client.callTool({ name: "arise_registry_list", arguments: { kind: "cron", repo: "r" } })).isError).toBe(true);
      await client.callTool({ name: "arise_registry_list", arguments: { kind: "cron", view: "registry", repo: "r" } });
      expect(calls.at(-1)?.url.pathname).toBe("/api/registry/entries/cron");
      expect(calls.at(-1)?.url.searchParams.get("repo")).toBe("r");
    } finally {
      await client.close();
    }
  });

  it("rejects mixed entry representations, agent-only system and project scope without repo", async () => {
    const { client, calls } = await setup({ options: { approve: async () => true } });
    try {
      for (const args of [
        { kind: "agents", id: "a", scope: "user", raw: "raw", value: {} },
        { kind: "tools", id: "a", scope: "user", raw: "raw", system: "system" },
        { kind: "agents", id: "a", scope: "project", raw: "raw" },
      ]) {
        expect((await client.callTool({ name: "arise_registry_save", arguments: args })).isError).toBe(true);
      }
      expect(calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });
});
