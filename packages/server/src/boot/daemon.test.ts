import { expect, test } from "bun:test";
import pino from "pino";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon, startTunnel } from "./daemon.js";
import { bootConfig } from "./env.js";

test("cloudflared is never started without explicit quick opt-in and only targets webhook ingress", async () => {
  const urls: string[] = [];
  const tunnel = { url: "https://example.trycloudflare.com", stop: () => undefined };
  const start = (url: string) => {
    urls.push(url);
    return Promise.resolve(tunnel);
  };
  const log = pino({ level: "silent" });
  expect(await startTunnel(bootConfig({}), log, start)).toBeUndefined();
  expect(urls).toEqual([]);
  expect(await startTunnel(bootConfig({ ARISE_TUNNEL: "quick", ARISE_PORT: "8888" }), log, start)).toBe(tunnel);
  expect(urls).toEqual(["http://127.0.0.1:8889"]);
  await startTunnel(bootConfig({ ARISE_TUNNEL: "quick", ARISE_WEBHOOK_PORT: "9999" }), log, start);
  expect(urls[1]).toBe("http://127.0.0.1:9999");
  expect(await startTunnel(bootConfig({ ARISE_TUNNEL: "quick" }), log, () => Promise.reject(new Error("unavailable")))).toBeUndefined();
});

test("daemon refuses a non-loopback bind without an explicit API token", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-daemon-"));
  await expect(startDaemon({ ARISE_HOME: home, ARISE_HOST: "0.0.0.0", ARISE_PORT: "0" })).rejects.toThrow("ARISE_HOST is not loopback");
});
