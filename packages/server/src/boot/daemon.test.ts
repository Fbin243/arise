import { expect, spyOn, test } from "bun:test";
import pino from "pino";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon, startTunnel } from "./daemon.js";
import { bootConfig, type Vars } from "./env.js";
import { QuestService } from "../app/quest-service.js";
import { homeLockPath, liveHolder, processLockDeps } from "./home-lock.js";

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

function startupVars(home: string): Vars {
  return {
    ARISE_HOME: home,
    ARISE_API_TOKEN: "isolated-daemon-test-token",
    ARISE_PORT: "0",
    ARISE_WEBHOOK_PORT: "0",
    ARISE_LOG_LEVEL: "silent",
    GITHUB_TOKEN: "test",
    HOME: home,
    PATH: join(home, "empty"),
  };
}

test("daemon recovers a guard left by an exited child and releases the main lock on stop", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-daemon-"));
  const guard = `${homeLockPath(home)}.guard`;
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => undefined, 1000)"]);
  try {
    const startId = processLockDeps.startId(child.pid);
    expect(startId).not.toBe("");
    child.kill();
    await child.exited;
    mkdirSync(join(home, "state"));
    writeFileSync(guard, JSON.stringify({ pid: child.pid, startId }));
    expect(existsSync(homeLockPath(home))).toBe(false);
    const daemon = await startDaemon(startupVars(home));
    try {
      expect(liveHolder(home)?.pid).toBe(process.pid);
      expect(existsSync(guard)).toBe(false);
    } finally {
      await daemon.stop();
    }
    expect(existsSync(homeLockPath(home))).toBe(false);
  } finally {
    child.kill();
    await child.exited;
    rmSync(home, { recursive: true, force: true });
  }
}, 10_000);

test.each(["live", "unverifiable"])(
  "daemon reports and preserves a %s guard",
  async (kind) => {
    const home = mkdtempSync(join(tmpdir(), "arise-daemon-"));
    const guard = `${homeLockPath(home)}.guard`;
    const evidence = kind === "live" ? JSON.stringify({ pid: process.pid, startId: processLockDeps.startId(process.pid) }) : "partial";
    try {
      mkdirSync(join(home, "state"));
      writeFileSync(guard, evidence);
      const startup = startDaemon(startupVars(home)).then(async (daemon) => {
        await daemon.stop();
        throw new Error("daemon unexpectedly started");
      });
      const conflict =
        kind === "live"
          ? `pid ${String(process.pid)}) holds the startup guard ${guard}`
          : `cannot verify ownership of the daemon startup guard ${guard}`;
      await expect(startup).rejects.toThrow(conflict);
      expect(readFileSync(guard, "utf8")).toBe(evidence);
      expect(existsSync(homeLockPath(home))).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
  10_000,
);

test("a watcher written during daemon activation becomes visible without another write", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-daemon-"));
  mkdirSync(join(home, "watchers"));
  const entered = Promise.withResolvers<QuestService>();
  const resume = Promise.withResolvers<void>();
  const recover = spyOn(QuestService.prototype, "recover").mockImplementationOnce(function (this: QuestService) {
    entered.resolve(this);
    return resume.promise;
  });
  const startup = startDaemon(startupVars(home));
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
