import { expect, test } from "bun:test";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { createOpenCodeAccounts } from "@arise/adapters";
import { accountRoutes } from "../packages/server/src/http/accounts-routes.js";
import { providerProfileRoutes } from "../packages/server/src/http/provider-profile-routes.js";
import { ApiAuth, apiAccess } from "../packages/server/src/http/auth.js";
import { setup } from "../packages/server/src/app/test-support.js";
import { nativeApi, nativeMcp } from "./fixtures/agent-native-semantics.js";
import { syntheticAccounts } from "./fixtures/agent-synthetic-accounts.js";
import { semanticsFixture } from "./fixtures/agent-semantics.js";
import { fileProfileSettings } from "../packages/adapters/src/profile-settings.js";

test("synthetic private provider flow traverses real MCP daemon schemas SDK adapter and private fixture storage with rollback", async () => {
  const context = setup();
  const fixture = syntheticAccounts(context.dir);
  const accounts = createOpenCodeAccounts(fixture.host);
  const app = new Hono()
    .use("/api/*", apiAccess({ auth: new ApiAuth("test-api-token"), allowedOrigins: [] }))
    .route("/api", accountRoutes(accounts))
    .route("/api", providerProfileRoutes(accounts));
  app.onError((error, c) => c.json({ error: error.message }, 400));
  const secrets = new Map([
    ["secret:1111111111111111", "synthetic-key-one"],
    ["secret:2222222222222222", "synthetic-key-two"],
  ]);
  const mcp = await nativeMcp(nativeApi(app), {
    consumeSecret: async (reference) => {
      const value = secrets.get(reference);
      secrets.delete(reference);
      if (value === undefined) throw new Error("Synthetic secret already consumed");
      return value;
    },
  });
  try {
    expect((await app.request("/api/provider-profiles")).status).toBe(401);
    const input = { id: "fixture", kind: "key", methodId: "key", keyRef: "secret:1111111111111111", label: "Fixture" };
    expect((await mcp.client.callTool({ name: "arise_provider_connect", arguments: input })).isError).toBe(true);
    expect(secrets.size).toBe(2);
    const result = await mcp.write("arise_provider_connect", "provider_connect", input);
    expect(result).toEqual({ ok: true });
    expect(JSON.stringify(result)).not.toContain("synthetic-key-one");
    const profile = fixture.credentials[0];
    if (profile === undefined) throw new Error("Missing synthetic profile");
    expect(profile).toMatchObject({ label: "Fixture", active: true });
    expect((await stat(fixture.file)).mode & 0o777).toBe(0o600);
    expect(await readFile(fixture.file, "utf8")).toContain("synthetic-key-one");
    const calls = fixture.calls.length;
    mcp.allow("provider_connect", input);
    expect((await mcp.client.callTool({ name: "arise_provider_connect", arguments: input })).isError).toBe(true);
    expect(fixture.calls).toHaveLength(calls);
    expect(fixture.credentials).toHaveLength(1);
    expect(JSON.stringify(await mcp.client.callTool({ name: "arise_provider_profile_list", arguments: {} }))).not.toContain(
      "synthetic-key-one",
    );
    expect(
      await mcp.write("arise_provider_profile_rename", "provider_profile_rename", {
        provider: "fixture",
        profile: profile.id,
        label: "Renamed",
      }),
    ).toMatchObject({ ok: true });
    expect(fixture.credentials[0]?.label).toBe("Renamed");
    fixture.refuseLabel(true);
    const replacement = { id: "fixture", kind: "key", methodId: "key", keyRef: "secret:2222222222222222", replaceProfile: profile.id };
    mcp.allow("provider_connect", replacement);
    const failed = await mcp.client.callTool({ name: "arise_provider_connect", arguments: replacement });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed)).not.toContain("synthetic-key-two");
    expect(fixture.credentials).toHaveLength(1);
    expect(fixture.credentials[0]).toMatchObject({ id: profile.id, active: true, label: "Renamed" });
    expect(await readFile(fixture.file, "utf8")).not.toContain("synthetic-key-two");
    expect(await mcp.write("arise_provider_profile_settings_set", "provider_profile_settings_set", { autoSwitch: false })).toEqual({
      autoSwitch: false,
    });
    expect(await mcp.data("arise_provider_profile_settings_get")).toEqual({ autoSwitch: false });
    expect(fileProfileSettings(join(context.dir, "profile-settings.json")).read()).toEqual({ autoSwitch: false });
    fixture.refuseLabel(false);
    expect(
      await mcp.write("arise_provider_profile_delete", "provider_profile_delete", { provider: "fixture", profile: profile.id }),
    ).toMatchObject({ ok: true });
    expect(fixture.credentials).toEqual([]);
  } finally {
    await mcp.close();
    context.engine.close();
    await rm(context.dir, { recursive: true, force: true });
  }
}, 30000);

test("native saved model prices are read-only and invented nested price config rolls back without changing the snapshot", async () => {
  const ctx = await semanticsFixture();
  try {
    const prices = await ctx.data("arise_model_prices_get");
    expect(prices).toMatchObject({ rates: [] });
    const before = await ctx.data("arise_config_get", { scope: "user" });
    const invalid = {
      scope: "user",
      value: { modelPrices: { fixture: { cost: { input: 0, output: -1, tiers: [{ cache: { read: false } }] } } } },
    };
    ctx.allow("config_set", invalid);
    expect((await ctx.client.callTool({ name: "arise_config_set", arguments: invalid })).structuredContent).toMatchObject({
      error: { httpStatus: 422 },
    });
    expect(await ctx.data("arise_config_get", { scope: "user" })).toEqual(before);
    expect(await ctx.data("arise_model_prices_get")).toEqual(prices);
  } finally {
    await ctx.close();
  }
}, 30000);

test("native MCP price reads preserve validated saved nested tiers and reject writes without changing durable catalogs", async () => {
  const context = setup();
  const rates = [
    {
      provider: "fixture",
      model: "nested",
      cost: {
        input: 0,
        output: 2,
        cache_read: 0,
        tiers: [{ tier: { type: "context", size: 200_000 }, input: 1, output: 3 }],
      },
    },
  ];
  const snapshot = { source: "https://models.dev/api.json", fetchedAt: 1234, payload: rates };
  context.engine.store.catalogs.put("models.dev", snapshot);
  const mcp = await nativeMcp(nativeApi(context.rawApp));
  try {
    expect(await mcp.data("arise_model_prices_get")).toMatchObject({ rates });
    expect(
      (
        await context.rawApp.request("/api/model-prices", {
          method: "PUT",
          headers: { authorization: "Bearer test-api-token", "content-type": "application/json" },
          body: JSON.stringify({ rates: [{ cost: { input: -1 } }] }),
        })
      ).status,
    ).toBe(404);
    expect(context.engine.store.catalogs.get("models.dev")).toEqual(snapshot);
    expect((await context.rawApp.request("/api/model-prices")).status).toBe(401);
  } finally {
    await mcp.close();
    context.engine.close();
    await rm(context.dir, { recursive: true, force: true });
  }
});
