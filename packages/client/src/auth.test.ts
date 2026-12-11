import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authenticatedFetch, readApiToken } from "./auth.js";
import { createApiClient, unwrap } from "./api.js";
import { subscribeEvents } from "./events.js";

const originalHome = process.env["ARISE_HOME"];
const originalToken = process.env["ARISE_API_TOKEN"];
const dirs: string[] = [];
afterEach(() => {
  if (originalHome === undefined) delete process.env["ARISE_HOME"];
  else process.env["ARISE_HOME"] = originalHome;
  if (originalToken === undefined) delete process.env["ARISE_API_TOKEN"];
  else process.env["ARISE_API_TOKEN"] = originalToken;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("token resolution prefers env, then ARISE_HOME state, and explains missing tokens", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-token-"));
  dirs.push(home);
  process.env["ARISE_HOME"] = home;
  process.env["ARISE_API_TOKEN"] = "env-token";
  expect(await readApiToken(null)).toBe("env-token");
  delete process.env["ARISE_API_TOKEN"];
  await expect(readApiToken(null)).rejects.toThrow("missing");
  mkdirSync(join(home, "state"));
  writeFileSync(join(home, "state", "api-token"), "file-token\n");
  expect(await readApiToken(null)).toBe("file-token");
  writeFileSync(join(home, "state", "api-token"), "\n");
  await expect(readApiToken(null)).rejects.toThrow("empty");
  rmSync(join(home, "state", "api-token"));
  mkdirSync(join(home, "state", "api-token"));
  await expect(readApiToken(null)).rejects.toThrow();
});

test("default typed client and SSE send the bearer token, preserving explicit credentials", async () => {
  process.env["ARISE_API_TOKEN"] = "client-token";
  const seen: string[] = [];
  let ready: (() => void) | undefined;
  const event = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      seen.push(request.headers.get("authorization") ?? "");
      if (new URL(request.url).pathname === "/api/events") {
        ready?.();
        return new Response("event: ready\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } });
      }
      return Response.json({ ok: true });
    },
  });
  let stop: (() => void) | undefined;
  try {
    expect(await unwrap(createApiClient(server.url.href).api.health.$get())).toEqual({ ok: true });
    expect((await authenticatedFetch(new Request(server.url.href, { headers: { authorization: "Bearer explicit" } }))).status).toBe(200);
    stop = subscribeEvents(server.url.href, {}, { retryMs: 1 });
    await event;
    expect(seen).toEqual(["Bearer client-token", "Bearer explicit", "Bearer client-token"]);
  } finally {
    stop?.();
    await server.stop(true);
  }
});

test("client reads the same home-scoped Keychain credential and propagates access failures", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-token-vault-"));
  dirs.push(home);
  process.env["ARISE_HOME"] = home;
  delete process.env["ARISE_API_TOKEN"];
  const keys: unknown[] = [];
  const vault = {
    get: (key: { service: string; name: string }) => {
      keys.push(key);
      return Promise.resolve("stored-token");
    },
    set: () => Promise.reject(new Error("must not write")),
  };
  expect(await readApiToken(vault)).toBe("stored-token");
  expect(await readApiToken(vault)).toBe("stored-token");
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatchObject({ service: "arise.local" });
  await expect(readApiToken({ ...vault, get: () => Promise.reject(new Error("denied")) })).rejects.toThrow("denied");
});

test("default credential transport refuses remote URLs before reading the token", async () => {
  process.env["ARISE_API_TOKEN"] = "never-forward-fixture";
  await expect(authenticatedFetch("https://example.invalid/api/status")).rejects.toThrow("explicit trusted configuration");
  await expect(createApiClient("https://example.invalid").api.health.$get()).rejects.toThrow("explicit trusted configuration");
});

test("authenticated requests never follow redirects to another listener", async () => {
  process.env["ARISE_API_TOKEN"] = "redirect-fixture";
  let forwarded = false;
  const receiver = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      forwarded = true;
      return Response.json({ ok: true });
    },
  });
  const sender = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      return Response.redirect(receiver.url.href);
    },
  });
  try {
    await expect(authenticatedFetch(sender.url.href)).rejects.toThrow();
    expect(forwarded).toBe(false);
  } finally {
    await sender.stop(true);
    await receiver.stop(true);
  }
});
