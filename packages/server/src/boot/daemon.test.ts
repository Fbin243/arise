import { expect, spyOn, test } from "bun:test";
import pino from "pino";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon, startTunnel } from "./daemon.js";
import { bootConfig } from "./env.js";
import { QuestService } from "../app/quest-service.js";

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

test("a watcher written during daemon activation becomes visible without another write", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-daemon-"));
  mkdirSync(join(home, "watchers"));
  const entered = Promise.withResolvers<QuestService>();
  const resume = Promise.withResolvers<void>();
  const recover = spyOn(QuestService.prototype, "recover").mockImplementationOnce(function (this: QuestService) {
    entered.resolve(this);
    return resume.promise;
  });
  const startup = startDaemon({
    ARISE_HOME: home,
    ARISE_PORT: "0",
    ARISE_WEBHOOK_PORT: "0",
    ARISE_LOG_LEVEL: "silent",
    GITHUB_TOKEN: "test",
    HOME: home,
    PATH: join(home, "empty"),
  });
  try {
    const service = await Promise.race([entered.promise, startup.then((daemon) => daemon.service)]);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(service.config.baseRegistries.watchers.has("during-start")).toBe(false);
    writeFileSync(join(home, "watchers", "during-start.yaml"), "run: poll.sh\nevery: 30s\n");
    resume.resolve();
    await startup;
    const deadline = performance.now() + 2200;
    while (!service.config.baseRegistries.watchers.has("during-start") && performance.now() < deadline) await Bun.sleep(10);
    expect(service.config.baseRegistries.watchers.get("during-start")?.value.run).toBe("poll.sh");
  } finally {
    resume.resolve();
    recover.mockRestore();
    try {
      const daemon = await startup;
      await daemon.stop();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
}, 10_000);
