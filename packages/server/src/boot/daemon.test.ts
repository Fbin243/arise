import { expect, spyOn, test } from "bun:test";
import pino from "pino";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon, startTunnel } from "./daemon.js";
import { bootConfig } from "./env.js";
import { QuestService } from "../app/quest-service.js";
import adapters from "../../../adapters/package.json";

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

test("daemon restart updates context limits before launching a replacement owned OpenCode server", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-daemon-context-"));
  const binary = join(home, ".local/share/arise/runtime/opencode");
  const config = join(home, "config.yaml");
  const installed = join(home, "runtime", "opencode", "config", "dcp.json");
  const captured = join(home, "dcp-at-launch.json");
  const vars = { ARISE_HOME: home, ARISE_PORT: "0", ARISE_WEBHOOK_PORT: "0", ARISE_LOG_LEVEL: "silent", GITHUB_TOKEN: "test", HOME: home };
  const version = adapters.dependencies["@opencode/client"];
  try {
    mkdirSync(join(home, ".local/share/arise/runtime"), { recursive: true });
    const serve = `${binary}-serve.ts`;
    const probe = `#!/bin/sh
if [ "$1" = "--version" ]; then
  printf '%s\\n' '${version}'
  exit 0
fi
exec "$0-bun" "$0-serve.ts" "$@"
`;
    writeFileSync(binary, probe, { mode: 0o700 });
    const versionCheck = Bun.spawn([binary, "--version"], { stdout: "pipe", timeout: 5_000 });
    const [reportedVersion, exitCode] = await Promise.all([new Response(versionCheck.stdout).text(), versionCheck.exited]);
    expect(exitCode).toBe(0);
    expect(reportedVersion.trim()).toBe(version);
    symlinkSync(process.execPath, `${binary}-bun`);
    writeFileSync(
      serve,
      `const config = await Bun.file(process.env.OPENCODE_CONFIG_DIR + "/dcp.json").json();
await Bun.write(${JSON.stringify(captured)}, JSON.stringify({ pid: process.pid, config }));
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.argv[process.argv.indexOf("--port") + 1]),
  fetch: (request) => new URL(request.url).pathname === "/api/info"
    ? Response.json({ version: ${JSON.stringify(version)} })
    : new Response(null, { status: 404 }),
});
`,
    );
    writeFileSync(config, "model: test/model\ncontextLimits: { default: 70000 }\n");
    const first = await startDaemon(vars);
    let firstPid: number;
    try {
      const launch = JSON.parse(readFileSync(captured, "utf8"));
      firstPid = launch.pid;
      expect(launch.config.compress).toMatchObject({ minContextLimit: 70000, maxContextLimit: 70000 });
      writeFileSync(config, 'model: test/model\ncontextLimits:\n  default: { min: "10%", max: "90%" }\n  byModel: { test/model: 50000 }\n');
      expect(first.service.reloadAll()).toEqual([]);
      expect(JSON.parse(readFileSync(installed, "utf8")).compress).toMatchObject({ minContextLimit: 70000, maxContextLimit: 70000 });
    } finally {
      await first.stop();
    }
    expect(() => process.kill(firstPid, 0)).toThrow();
    const second = await startDaemon(vars);
    try {
      const launch = JSON.parse(readFileSync(captured, "utf8"));
      expect(launch.pid).not.toBe(firstPid);
      expect(launch.config.compress).toMatchObject({
        minContextLimit: "10%",
        maxContextLimit: "90%",
        modelMinLimits: { "test/model": 50000 },
        modelMaxLimits: { "test/model": 50000 },
      });
    } finally {
      await second.stop();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);
