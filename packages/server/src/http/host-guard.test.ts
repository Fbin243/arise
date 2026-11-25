import { afterEach, expect, test } from "bun:test";
import { hmacHeader } from "@arise/core";
import type { QuestService } from "../app/quest-service.js";
import { setup } from "../app/test-support.js";
import { HostAllowlist } from "./host-guard.js";
import { createApp } from "./app.js";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { ActivityHub } from "../infra/activity.js";
import { ApiAuth } from "./auth.js";
import { createWebhookApp } from "./webhooks.js";
import { defaultOrigins } from "./origin.js";

const engines: QuestService[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.close();
});

function fixture(extraFiles: Record<string, string> = {}) {
  const ctx = setup({}, undefined, extraFiles);
  engines.push(ctx.engine);
  return ctx;
}

const bearer = { authorization: "Bearer test-api-token" };

test("allowlist accepts loopback names with any port and rejects everything else", () => {
  const hosts = new HostAllowlist();
  for (const host of ["127.0.0.1", "127.0.0.1:7777", "localhost", "LOCALHOST:5173", "[::1]", "[::1]:7777"]) {
    expect(hosts.allows(host)).toBe(true);
  }
  for (const host of [
    "evil.example",
    "evil.example:7777",
    "127.0.0.1.evil.example",
    "localhost.",
    "127.0.0.2",
    "::1",
    "",
    "a b",
    "x@localhost",
    "localhost:99999x",
  ]) {
    expect(hosts.allows(host)).toBe(false);
  }
  expect(hosts.allows(undefined)).toBe(false);
});

test("extra hosts match by name, or by name and port when a port is given", () => {
  const hosts = new HostAllowlist(["arise.example", "box.lan:8443"]);
  expect(hosts.allows("arise.example")).toBe(true);
  expect(hosts.allows("Arise.Example:9000")).toBe(true);
  expect(hosts.allows("box.lan:8443")).toBe(true);
  expect(hosts.allows("box.lan")).toBe(false);
  expect(hosts.allows("box.lan:1")).toBe(false);
  expect(hosts.origins().sort()).toEqual(["http://arise.example", "http://box.lan:8443", "https://arise.example", "https://box.lan:8443"]);
  expect(() => new HostAllowlist(["bad host"])).toThrow("invalid allowed host");
});

test("main listener answers 403 to a foreign Host even with a valid token, over a real socket", async () => {
  const { rawApp } = fixture();
  const server = Bun.serve({ fetch: rawApp.fetch, port: 0, hostname: "127.0.0.1" });
  try {
    for (const path of ["/api/quests", "/api/health", "/auth?token=x", "/"]) {
      const foreign = await fetch(new URL(path, server.url), { headers: { ...bearer, host: "evil.example" } });
      expect(foreign.status).toBe(403);
      expect(await foreign.json()).toEqual({ error: "host not allowed" });
      const rebinding = await fetch(new URL(path, server.url), { headers: { ...bearer, host: `evil.example:${server.port}` } });
      expect(rebinding.status).toBe(403);
    }
    expect((await fetch(new URL("/api/quests", server.url), { headers: bearer })).status).toBe(200);
    expect((await fetch(new URL("/api/quests", `http://localhost:${server.port}`), { headers: bearer })).status).toBe(200);
  } finally {
    await server.stop(true);
  }
});

test("Host header and request URL must both be allowed", async () => {
  const { rawApp } = fixture();
  expect((await rawApp.request("/api/quests", { headers: { ...bearer, host: "evil.example" } })).status).toBe(403);
  expect((await rawApp.request("http://evil.example/api/quests", { headers: bearer })).status).toBe(403);
  expect((await rawApp.request("http://evil.example/api/quests", { headers: { ...bearer, host: "127.0.0.1:7777" } })).status).toBe(403);
  expect((await rawApp.request("/api/quests", { headers: { ...bearer, host: "[::1]:7777" } })).status).toBe(200);
});

test("ARISE_ALLOWED_HOSTS extends the main listener and its writable origins", async () => {
  const { engine, dir } = fixture();
  const hosts = new HostAllowlist(["arise.example"]);
  const app = createApp({
    auth: new ApiAuth("test-api-token"),
    engine,
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: () => Promise.reject(new Error("unused")),
      oauthStatus: () => Promise.reject(new Error("unused")),
      completeOauth: () => Promise.resolve(),
    },
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: defaultOrigins(7777, hosts.origins()),
    hosts,
    stopFile: `${dir}/STOP`,
  });
  const headers = { ...bearer, host: "arise.example" };
  expect((await app.request("/api/quests", { headers })).status).toBe(200);
  expect((await app.request("/api/stop", { method: "POST", headers: { ...headers, origin: "https://arise.example" } })).status).toBe(200);
  expect((await app.request("/api/stop", { method: "POST", headers: { ...headers, origin: "https://other.example" } })).status).toBe(403);
  expect((await app.request("/api/quests", { headers: { ...bearer, host: "other.example" } })).status).toBe(403);
});

test("webhook listener checks Host too and learns the tunnel host at runtime", async () => {
  const { engine } = fixture({
    "webhooks/x.yaml": "verify:\n  hmac-sha256:\n    secret: HOOK_SECRET\n    header: x-signature\nthen: []\n",
  });
  engine.secrets.set("HOOK_SECRET", "test-secret");
  engine.reloadAll();
  const hosts = new HostAllowlist();
  const app = createWebhookApp(engine, hosts);
  const raw = "{}";
  const signed = { "x-signature": hmacHeader("test-secret", raw, "") };
  const send = (host: string) => app.request("/hooks/x", { method: "POST", body: raw, headers: { ...signed, host } });
  expect((await send("127.0.0.1:7778")).status).toBe(202);
  expect((await send("random-words.trycloudflare.com")).status).toBe(403);
  expect((await app.request("/health", { headers: { host: "random-words.trycloudflare.com" } })).status).toBe(403);
  hosts.add(new URL("https://random-words.trycloudflare.com").hostname);
  expect((await send("random-words.trycloudflare.com")).status).toBe(202);
  expect((await send("evil.example")).status).toBe(403);
});
