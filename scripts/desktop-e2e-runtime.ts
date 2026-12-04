import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desktopE2eEnv } from "./desktop-e2e-env.ts";

export interface TestApp {
  version: string;
  buildId: string;
  assetsHash: string;
  app: string;
}
export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected test record");
  return Object.fromEntries(Object.entries(value));
}
export function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected test string");
  return value;
}
export function testApp(value: unknown): TestApp {
  const item = record(value);
  return { version: text(item["version"]), buildId: text(item["buildId"]), assetsHash: text(item["assetsHash"]), app: text(item["app"]) };
}
export interface RunningDesktop {
  home: string;
  root: string;
  port: number;
  child: ReturnType<typeof Bun.spawn>;
  env: Record<string, string | undefined>;
}

export async function until<T>(read: () => T | undefined | Promise<T | undefined>, label: string, timeout = 120000): Promise<T> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(100);
  }
  throw new Error(`Timed out: ${label}`);
}

export async function api(run: RunningDesktop, path: string, body?: object): Promise<unknown> {
  const token = readFileSync(join(run.home, "state/api-token"), "utf8").trim();
  const response = await fetch(`http://127.0.0.1:${run.port}/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`Isolated API ${path}: ${response.status}`);
  return response.json();
}

export async function freePort(): Promise<number> {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = server.port;
  await server.stop(true);
  if (port === undefined || port === 7777) return freePort();
  return port;
}

export async function launch(options: {
  root: string;
  app: TestApp;
  release: string;
  pin: string;
  crash?: boolean;
}): Promise<RunningDesktop> {
  const home = join(options.root, "data");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\nmodel: test/desktop-e2e\n");
  const app = join(options.root, "Arise.app");
  cpSync(options.app.app, app, { recursive: true });
  const port = await freePort();
  const log = Bun.file(join(options.root, "shell.log"));
  const env = {
    ...desktopE2eEnv(),
    HOME: options.root,
    ARISE_HOME: home,
    ARISE_PORT: String(port),
    ARISE_WEBHOOK_PORT: String(await freePort()),
    ARISE_DESKTOP_TEST_RELEASES: options.release,
    ARISE_DESKTOP_TEST_PIN: options.pin,
    ...(options.crash === true ? { ARISE_DESKTOP_TEST_CRASH_AFTER_SPAWN: "1" } : {}),
  };
  const child = Bun.spawn([join(app, "Contents/MacOS/arise-desktop")], {
    cwd: options.root,
    env,
    stdin: "ignore",
    stdout: log,
    stderr: log,
  });
  const run = { home, root: options.root, port, child, env };
  await until(async () => {
    if (child.exitCode !== null) throw new Error(`Isolated shell exited: ${String(child.exitCode)}; ${options.root}`);
    if (!existsSync(join(home, "state/api-token"))) return;
    try {
      return await api(run, "version");
    } catch (error) {
      if (!(error instanceof Error)) throw error;
    }
  }, "isolated shell readiness");
  return run;
}

export async function restartRecovery(run: RunningDesktop): Promise<void> {
  const plan = record(JSON.parse(readFileSync(join(run.home, "state/desktop-upgrade.json"), "utf8")));
  const helper = join(text(plan["work"]), "helper");
  await until(() => {
    const processes = Bun.spawnSync(["/bin/ps", "-axo", "command="]).stdout.toString().split("\n");
    return processes.some((command) => command.startsWith(`${helper} --desktop-update-helper `)) ? undefined : true;
  }, "interrupted helper exit");
  const child = Bun.spawn([join(run.root, "Arise.app/Contents/MacOS/arise-desktop")], {
    cwd: run.root,
    env: run.env,
    stdin: "ignore",
    stdout: Bun.file(join(run.root, "recovery.log")),
    stderr: Bun.file(join(run.root, "recovery.log")),
  });
  if ((await child.exited) !== 0) throw new Error("Isolated recovery startup refused");
}

export async function seed(run: RunningDesktop): Promise<string> {
  const readiness = record(await api(run, "upgrade/readiness"));
  if (!Array.isArray(readiness["problems"]) || readiness["problems"].length !== 0) {
    throw new Error(`Isolated configuration is not ready: ${JSON.stringify(readiness["problems"])}`);
  }
  const token = readFileSync(join(run.home, "state/api-token"), "utf8").trim();
  const response = await fetch(`http://127.0.0.1:${run.port}/api/pipelines/desktop-hold?scope=user`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      value: {
        id: "desktop-hold",
        steps: [{ id: "gate", uses: "approval", with: { message: "Retain this pending approval across a desktop upgrade" } }],
      },
    }),
  });
  if (!response.ok) throw new Error(`Cannot seed isolated pipeline: ${await response.text()}`);
  const id = text(
    record(await api(run, "requests", { text: "Preserve my pending prompt", source: "desktop-e2e", pipeline: "desktop-hold" }))["id"],
  );
  await until(async () => {
    const quest = record(await api(run, `quests/${id}`));
    return quest["status"] === "awaiting_approval" ? quest : undefined;
  }, "pending approval");
  writeFileSync(join(run.home, "e2e-start"), "confirmed");
  return id;
}

export async function stop(run: RunningDesktop): Promise<void> {
  const pids = new Set<number>();
  const marker = join(run.home, "state/desktop-upgrade.json");
  if (existsSync(marker)) {
    const plan = record(JSON.parse(readFileSync(marker, "utf8")));
    if (typeof plan["candidatePid"] === "number") pids.add(plan["candidatePid"]);
  }
  if (run.child.exitCode === null) pids.add(run.child.pid);
  for (const pid of pids) {
    const identity = Bun.spawnSync(["/bin/ps", "-p", String(pid), "-o", "command="]).stdout.toString();
    if (!identity.includes(join(run.root, "Arise.app/Contents/MacOS/arise-desktop"))) continue;
    process.kill(pid, "SIGTERM");
  }
  await until(
    async () => {
      try {
        await fetch(`http://127.0.0.1:${run.port}/health`, { signal: AbortSignal.timeout(500) });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        return true;
      }
    },
    "isolated daemon shutdown",
    30000,
  );
}
