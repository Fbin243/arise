import { afterEach, expect, test } from "bun:test";
import { setup } from "../app/test-support.js";
import type { QuestService } from "../app/quest-service.js";
import { ApiAuth } from "./auth.js";

const engines: QuestService[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.close();
});

function fixture() {
  const ctx = setup();
  engines.push(ctx.engine);
  return ctx;
}

test("API requires a valid bearer on every method, even without Origin", async () => {
  const { rawApp } = fixture();
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    expect((await rawApp.request("/api/quests", { method })).status).toBe(401);
    expect((await rawApp.request("/api/quests", { method, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
  }
  expect((await rawApp.request("/api/quests", { headers: { authorization: "Bearer test-api-token" } })).status).toBe(200);
  expect((await rawApp.request("/api/quests", { headers: { origin: "http://127.0.0.1:7777" } })).status).toBe(401);
  expect((await rawApp.request("/api/events")).status).toBe(401);
  expect(await (await rawApp.request("/api/health")).json()).toEqual({ ok: true });
  expect((await rawApp.request("/api/health/doctor")).status).toBe(401);
});

test("main listener refuses every Cloudflare marker, including health and login", async () => {
  const { rawApp } = fixture();
  for (const header of ["cf-connecting-ip", "cf-ray", "cf-visitor"]) {
    for (const path of ["/api/quests", "/api/health", "/auth", "/"]) {
      expect((await rawApp.request(path, { headers: { [header]: "", authorization: "Bearer test-api-token" } })).status).toBe(403);
    }
  }
});

test("one-time login sets a private cookie, supports API and SSE, and blocks cross-origin writes", async () => {
  const { rawApp, auth } = fixture();
  const path = `/auth?token=${auth.loginCode()}`;
  const login = await rawApp.request(path);
  expect(login.status).toBe(302);
  expect(login.headers.get("referrer-policy")).toBe("no-referrer");
  expect(login.headers.get("cache-control")).toBe("no-store");
  const cookie = login.headers.get("set-cookie") ?? "";
  expect(cookie).toContain("HttpOnly; SameSite=Strict; Path=/");
  expect((await rawApp.request(path)).status).toBe(401);
  expect((await rawApp.request("/api/quests", { headers: { cookie } })).status).toBe(200);
  expect((await rawApp.request("/api/stop", { method: "POST", headers: { cookie } })).status).toBe(403);
  expect((await rawApp.request("/api/stop", { method: "POST", headers: { cookie, origin: "https://evil.test" } })).status).toBe(403);
  expect((await rawApp.request("/api/stop", { method: "POST", headers: { cookie, origin: "http://127.0.0.1:7777" } })).status).toBe(200);
  const controller = new AbortController();
  const stream = await rawApp.request("/api/events", { headers: { cookie }, signal: controller.signal });
  expect(stream.status).toBe(200);
  expect(stream.headers.get("content-type")).toContain("text/event-stream");
  controller.abort();
  await stream.body?.cancel();
});

test("login codes expire and API can mint fresh codes only with a bearer", async () => {
  const { rawApp } = fixture();
  expect((await rawApp.request("/api/dashboard/login", { method: "POST" })).status).toBe(401);
  const response = await rawApp.request("/api/dashboard/login", { method: "POST", headers: { authorization: "Bearer test-api-token" } });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { path: string };
  expect((await rawApp.request(body.path)).status).toBe(302);
  const auth = new ApiAuth("secret");
  const now = Date.now;
  try {
    Date.now = () => 100;
    const code = auth.loginCode();
    Date.now = () => 120_101;
    expect(auth.login(code)).toBeUndefined();
    expect(auth.login("unknown")).toBeUndefined();
  } finally {
    Date.now = now;
  }
  expect(() => new ApiAuth("")).toThrow("empty");
  expect(auth.bearer("Basic secret")).toBe(false);
  expect(auth.bearer("Bearer ")).toBe(false);
});

test("sessions expire after their lifetime", () => {
  const auth = new ApiAuth("secret");
  const now = Date.now;
  try {
    Date.now = () => 1000;
    const cookie = auth.login(auth.loginCode()) ?? "";
    expect(cookie).toContain("Max-Age=43200");
    const pair = cookie.split(";")[0] ?? "";
    expect(auth.session(pair)).toBe(true);
    Date.now = () => 1000 + 12 * 3_600_000 - 1;
    expect(auth.session(pair)).toBe(true);
    Date.now = () => 1000 + 12 * 3_600_000;
    expect(auth.session(pair)).toBe(false);
    expect(auth.session(pair)).toBe(false);
    expect(auth.session(undefined)).toBe(false);
    expect(auth.session("arise_session=unknown")).toBe(false);
  } finally {
    Date.now = now;
  }
});

test("sessions survive a daemon restart with the same token but not a token change or tampering", () => {
  const cookie = (new ApiAuth("secret").login(new ApiAuth("x").loginCode()) ?? "").split(";")[0] ?? "";
  expect(cookie).toBe("");
  const first = new ApiAuth("secret");
  const pair = (first.login(first.loginCode()) ?? "").split(";")[0] ?? "";
  expect(new ApiAuth("secret").session(pair)).toBe(true);
  expect(new ApiAuth("other").session(pair)).toBe(false);
  const [expires, nonce, signature] = pair.slice(14).split(".");
  expect(new ApiAuth("secret").session(`arise_session=${String(Number(expires) + 1)}.${nonce}.${signature}`)).toBe(false);
  expect(new ApiAuth("secret").session(`arise_session=${expires}.${nonce}.${signature}.extra`)).toBe(false);
  expect(new ApiAuth("secret").session(`arise_session=soon.${nonce}.${signature}`)).toBe(false);
  expect(new ApiAuth("secret").session(`arise_session=${expires}`)).toBe(false);
  first.logout(pair);
  expect(first.session(pair)).toBe(false);
  expect(new ApiAuth("secret").session(pair)).toBe(true);
  expect(new ApiAuth("other").session(pair)).toBe(false);
});

test("logout ends the session server-side and clears the cookie", async () => {
  const { rawApp, auth } = fixture();
  const login = await rawApp.request(`/auth?token=${auth.loginCode()}`);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const origin = "http://127.0.0.1:7777";
  expect((await rawApp.request("/api/dashboard/logout", { method: "POST", headers: { cookie } })).status).toBe(403);
  expect((await rawApp.request("/api/quests", { headers: { cookie } })).status).toBe(200);
  expect((await rawApp.request("/api/dashboard/logout", { method: "POST" })).status).toBe(401);
  const out = await rawApp.request("/api/dashboard/logout", { method: "POST", headers: { cookie, origin } });
  expect(out.status).toBe(200);
  expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
  expect((await rawApp.request("/api/quests", { headers: { cookie } })).status).toBe(401);
});
