import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pidFilePath } from "./env.js";
import { processAlive } from "./parent-watch.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => T | undefined, limitMs: number): Promise<T | undefined> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== undefined) return value;
    await sleep(50);
  }
  return undefined;
}

function freePorts(): number[] {
  const servers = [Bun.serve({ port: 0, fetch: () => new Response("") }), Bun.serve({ port: 0, fetch: () => new Response("") })];
  const ports = servers.map((s) => s.port ?? 0);
  for (const s of servers) void s.stop(true);
  return ports;
}

function pidLines(home: string): string[] | undefined {
  const path = pidFilePath(home);
  if (!existsSync(path)) return undefined;
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l !== "");
  return lines.length === 0 ? undefined : lines;
}

test("the daemon writes its pidfile, keeps the parent pid across a restart and stops when the parent dies", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-main-"));
  const [port, webhookPort] = freePorts();
  const parent = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" });
  const parentPid = String(parent.pid ?? 0);
  const main = join(import.meta.dir, "main.ts");
  const daemon = spawn(process.execPath, [main], {
    stdio: "ignore",
    env: {
      PATH: dirname(process.execPath),
      HOME: home,
      ARISE_HOME: home,
      ARISE_PORT: String(port),
      ARISE_WEBHOOK_PORT: String(webhookPort),
      ARISE_PARENT_PID: parentPid,
      ARISE_LOG_LEVEL: "silent",
    },
  });
  const spawned: number[] = [daemon.pid ?? 0];
  try {
    const first = await until(() => pidLines(home), 30_000);
    expect(first).toEqual([String(daemon.pid), parentPid]);

    process.kill(daemon.pid ?? 0, "SIGUSR2");
    const second = await until(() => {
      const lines = pidLines(home);
      return lines !== undefined && lines[0] !== first?.[0] ? lines : undefined;
    }, 30_000);
    expect(second?.[1]).toBe(parentPid);
    const restarted = Number(second?.[0]);
    spawned.push(restarted);
    expect(processAlive(restarted)).toBe(true);

    parent.kill("SIGKILL");
    const started = Date.now();
    const stopped = await until(() => (processAlive(restarted) ? undefined : true), 8000);
    expect(stopped).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(existsSync(pidFilePath(home))).toBe(false);
  } finally {
    parent.kill("SIGKILL");
    for (const pid of spawned) if (processAlive(pid)) process.kill(pid, "SIGKILL");
  }
}, 90_000);
