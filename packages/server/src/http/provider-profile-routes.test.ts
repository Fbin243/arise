import { expect, test } from "bun:test";
import { Hono } from "hono";
import { providerProfileRoutes } from "./provider-profile-routes.js";
import type { ProviderAuthPort } from "@arise/sdk/ports";

function setup() {
  const calls: string[][] = [];
  let autoSwitch = false;
  const port: ProviderAuthPort = {
    models: async () => [],
    providers: async () => [],
    connectKey: async () => undefined,
    startOauth: async () => ({ attemptId: "a", url: "", instructions: "", needsCode: false }),
    oauthStatus: async () => ({ status: "pending" }),
    completeOauth: async () => undefined,
    profiles: async () => [
      {
        id: "a",
        provider: "openai",
        label: "Work",
        method: "key",
        active: true,
        needsAuth: false,
        usage: { status: "unavailable", windows: [], checkedAt: 1 },
      },
    ],
    activateProfile: async (...args) => {
      calls.push(args);
    },
    renameProfile: async (...args) => {
      calls.push(args);
    },
    deleteProfile: async (...args) => {
      calls.push(args);
    },
    profileSettings: async () => ({ autoSwitch }),
    setProfileSettings: async (settings) => {
      autoSwitch = settings.autoSwitch;
      return { autoSwitch };
    },
  };
  return { port, calls, app: new Hono().route("/", providerProfileRoutes(port)) };
}

test("profile routes expose metadata and forward provider-scoped activation and labels", async () => {
  const { app, calls } = setup();
  const list = await app.request("/provider-profiles");
  expect(await list.json()).toMatchObject([{ id: "a", label: "Work" }]);
  expect((await app.request("/providers/openai/profiles/a/activate", { method: "POST" })).status).toBe(200);
  expect(
    (
      await app.request("/providers/openai/profiles/a", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Personal" }),
      })
    ).status,
  ).toBe(200);
  expect(calls).toEqual([
    ["openai", "a"],
    ["openai", "a", "Personal"],
  ]);
  expect((await app.request("/providers/openai/profiles/a", { method: "DELETE" })).status).toBe(200);
  expect(calls[2]).toEqual(["openai", "a"]);
  expect(
    (
      await app.request("/providers/openai/profiles/a", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: '{"label":" "}',
      })
    ).status,
  ).toBe(400);
});

test("older auth ports report profile operations unsupported", async () => {
  const { port } = setup();
  delete port.profiles;
  delete port.activateProfile;
  delete port.renameProfile;
  delete port.deleteProfile;
  delete port.profileSettings;
  delete port.setProfileSettings;
  const app = providerProfileRoutes(port);
  expect((await app.request("/provider-profiles")).status).toBe(501);
  expect((await app.request("/provider-profiles/settings")).status).toBe(501);
  expect(
    (
      await app.request("/provider-profiles/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: '{"autoSwitch":true}',
      })
    ).status,
  ).toBe(501);
  expect((await app.request("/providers/p/profiles/a/activate", { method: "POST" })).status).toBe(501);
  expect((await app.request("/providers/p/profiles/a", { method: "DELETE" })).status).toBe(501);
  expect(
    (
      await app.request("/providers/p/profiles/a", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: '{"label":"Work"}',
      })
    ).status,
  ).toBe(501);
});

test("profile settings round-trip the auto-switch toggle and reject malformed bodies", async () => {
  const { app } = setup();
  expect(await (await app.request("/provider-profiles/settings")).json()).toEqual({ autoSwitch: false });
  const put = (body: string) =>
    app.request("/provider-profiles/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body });
  const saved = await put('{"autoSwitch":true}');
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ autoSwitch: true });
  expect(await (await app.request("/provider-profiles/settings")).json()).toEqual({ autoSwitch: true });
  expect((await put('{"autoSwitch":"yes"}')).status).toBe(400);
  expect((await put("{}")).status).toBe(400);
});
