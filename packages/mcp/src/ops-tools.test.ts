import { describe, expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

const secretRef = "secret:1234567890abcdef";

describe("MCP operations and private key boundary", () => {
  it("never exposes one-time dashboard login links through diagnostic log reads", async () => {
    const { client } = await setup({
      reply: () => Response.json({ entries: [{ url: "http://localhost/auth?token=fixture-login-token", level: "info" }] }),
    });
    try {
      const result = await client.callTool({ name: "arise_daemon_logs_get", arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result)).not.toContain("fixture-login-token");
      expect(JSON.stringify(result)).toContain("REDACTED");
    } finally {
      await client.close();
    }
  });
  it("never accepts literal keys or arbitrary file references, and fails closed without both brokers", async () => {
    const { client, calls } = await setup();
    try {
      for (const args of [
        { name: "KEY", value: "private" },
        { name: "KEY", secretRef: "/some/file" },
        { name: "KEY", secretRef },
      ]) {
        expect((await client.callTool({ name: "arise_key_set", arguments: args })).isError).toBe(true);
      }
      expect(calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("requires private dashboard input when approval exists but no secret broker does", async () => {
    const { client, calls } = await setup({ options: { approve: async () => true } });
    try {
      const result = await client.callTool({ name: "arise_key_set", arguments: { name: "KEY", secretRef } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain("dashboard");
      expect(calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("consumes private references once and never returns the value even if daemon reflects it", async () => {
    const secret = "private-fixture-value";
    const { client, calls } = await setup({
      options: { approve: async () => true, consumeSecret: async () => secret },
      reply: () => Response.json({ ok: true, created: true, reflected: secret }),
    });
    try {
      const result = await client.callTool({ name: "arise_key_set", arguments: { name: "KEY", secretRef } });
      expect(result.isError).not.toBe(true);
      expect(calls[0]?.body).toEqual({ value: secret });
      expect(JSON.stringify(result)).not.toContain(secret);
      expect((await client.callTool({ name: "arise_key_set", arguments: { name: "KEY", secretRef } })).isError).toBe(true);
      expect(calls).toHaveLength(1);
    } finally {
      await client.close();
    }
  });

  it("redacts arbitrary reflected private credential failures", async () => {
    const secret = "unrecognizable-sensitive-fixture";
    const { client } = await setup({
      options: { approve: async () => true, consumeSecret: async () => secret },
      reply: () => Response.json({ error: secret, problems: [secret] }, { status: 422 }),
    });
    try {
      const result = await client.callTool({ name: "arise_key_set", arguments: { name: "KEY", secretRef } });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ error: { httpStatus: 422 } });
      expect(JSON.stringify(result)).not.toContain(secret);
    } finally {
      await client.close();
    }
  });

  it.each([
    ["arise_config_set", { scope: "user", value: { auto: false } }, "PUT", "/config", { value: { auto: false } }],
    [
      "arise_integration_set_enabled",
      { scope: "project", repo: "r", id: "i", enabled: true },
      "PATCH",
      "/integrations/i",
      { enabled: true },
    ],
    ["arise_integration_config_set", { scope: "user", id: "i", value: { x: 1 } }, "PUT", "/integrations/i/config", { value: { x: 1 } }],
    ["arise_provider_profile_settings_set", { autoSwitch: false }, "PUT", "/provider-profiles/settings", { autoSwitch: false }],
    ["arise_provider_profile_rename", { provider: "p", profile: "x", label: "new" }, "PATCH", "/providers/p/profiles/x", { label: "new" }],
  ] as const)("%s preserves configuration bodies", async (...[name, args, method, path, body]) => {
    const { client, calls } = await setup({ options: { approve: async () => true } });
    try {
      expect((await client.callTool({ name, arguments: args })).isError).not.toBe(true);
      expect(calls.at(-1)?.method).toBe(method);
      expect(calls.at(-1)?.url.pathname).toBe(`/api${path}`);
      expect(calls.at(-1)?.body).toEqual(body);
    } finally {
      await client.close();
    }
  });
});
