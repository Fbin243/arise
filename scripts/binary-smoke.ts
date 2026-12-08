import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  bytesToMb,
  checkSmokeBudgets,
  type Metrics,
  overrideBudgets,
  parseMacFootprintBytes,
  parseRssKb,
  readBudgets,
} from "./binary-metrics.ts";
import { hostTarget, outfileFor } from "./binary-targets.ts";
import { readSmokeVersion, stopSmokeProcess } from "./smoke-process.ts";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const BARE_PATH = "/usr/bin:/bin";
const SMOKE_API_TOKEN = "isolated-binary-smoke-token";
const idleMs = Number(flag("idle") ?? 3) * 1000;
const memoryMetric = process.platform === "darwin" ? "physical footprint" : "rss";

function inherited(env: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) => (value === undefined || name.startsWith("ARISE_") ? [] : [[name, value]])),
  );
}

function fail(message: string): never {
  throw new Error(message);
}

function freePort(): number {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = probe.port;
  probe.stop(true);
  return port;
}

async function healthy(at: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(at)}/api/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForHealth(port: number, daemon: Bun.Subprocess, started: number, logPath: string): Promise<number> {
  const deadline = started + 20000;
  while (!(await healthy(port))) {
    if (daemon.exitCode !== null) fail(`daemon exited with ${String(daemon.exitCode)}: ${readFileSync(logPath, "utf8")}`);
    if (performance.now() > deadline) fail("daemon did not become healthy within 20s");
    await Bun.sleep(25);
  }
  return performance.now() - started;
}

async function authed(at: number, token: string, route: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${String(at)}${route}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) fail(`GET ${route} returned ${String(res.status)}`);
  return res.text();
}

function idleMemoryMb(pid: number): number {
  const id = String(pid);
  const command =
    process.platform === "darwin"
      ? ["/usr/bin/footprint", "--noCategories", "--format", "bytes", "--pid", id]
      : ["ps", "-o", "rss=", "-p", id];
  const res = Bun.spawnSync(command);
  if (res.exitCode !== 0) fail(`cannot measure ${memoryMetric} for daemon ${id}: ${res.stderr.toString().trim()}`);
  const output = res.stdout.toString();
  return process.platform === "darwin" ? bytesToMb(parseMacFootprintBytes(output)) : parseRssKb(output) / 1024;
}

if (!args.includes("--no-build")) {
  const build = Bun.spawnSync(["bun", "scripts/build-binary.ts", "--host"], { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (build.exitCode !== 0) fail("build failed");
}

const binary = resolve(root, flag("binary") ?? outfileFor(hostTarget()));
const packageInfo: unknown = await Bun.file(join(root, "package.json")).json();
if (typeof packageInfo !== "object" || packageInfo === null || !("version" in packageInfo) || typeof packageInfo.version !== "string") {
  fail("root version is missing");
}
console.log(readSmokeVersion(binary, packageInfo.version));

if (Bun.which("opencode", { PATH: BARE_PATH }) !== null) fail(`opencode is installed in ${BARE_PATH}; the smoke must run without it`);

async function measureDaemon(port: number, home: string, daemon: Bun.Subprocess, started: number): Promise<Metrics> {
  const startupMs = await waitForHealth(port, daemon, started, join(home, "smoke.log"));
  const index = await (await fetch(`http://127.0.0.1:${String(port)}/`, { signal: AbortSignal.timeout(5000) })).text();
  if (!index.includes('id="root"')) fail("dashboard index was not served");
  const token = SMOKE_API_TOKEN;
  if (!(await authed(port, token, "/api/pipelines")).includes('"code-quest"')) fail("registry has no code-quest pipeline");
  if (!(await authed(port, token, "/api/webhooks")).includes('"github"')) fail("registry has no github webhook");
  await Bun.sleep(idleMs);
  return { startupMs, rssMb: idleMemoryMb(daemon.pid), binaryMb: bytesToMb(statSync(binary).size) };
}

async function sampleSmoke(sample: number): Promise<Metrics> {
  if (sample > 1) console.log(`confirming startup budget with fresh daemon (${sample - 1}/2)`);
  const home = mkdtempSync(join(tmpdir(), "arise-smoke-"));
  const cwd = mkdtempSync(join(tmpdir(), "arise-smoke-cwd-"));
  const port = freePort();
  const webhookPort = freePort();
  const log = openSync(join(home, "smoke.log"), "w");
  const started = performance.now();
  let daemon: Bun.Subprocess | undefined;
  try {
    daemon = Bun.spawn([binary, "daemon"], {
      cwd,
      env: {
        ...inherited(Bun.env),
        HOME: home,
        ARISE_HOME: home,
        ARISE_API_TOKEN: SMOKE_API_TOKEN,
        ARISE_PORT: String(port),
        ARISE_WEBHOOK_PORT: String(webhookPort),
        ARISE_TUNNEL: "none",
        GITHUB_TOKEN: "smoke-token",
        PATH: BARE_PATH,
      },
      stdout: log,
      stderr: log,
    });
    const metrics = await measureDaemon(port, home, daemon, started);
    reportSample(metrics);
    return metrics;
  } finally {
    try {
      if (daemon !== undefined) await stopSmokeProcess(daemon);
    } finally {
      closeSync(log);
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}

function reportSample(metrics: Metrics): void {
  console.log(
    `binary ${metrics.binaryMb.toFixed(1)} MB, startup ${metrics.startupMs.toFixed(0)} ms, ${memoryMetric} ${metrics.rssMb.toFixed(1)} MB after ${String(idleMs / 1000)}s idle`,
  );
}

try {
  const budgets = overrideBudgets(readBudgets(readFileSync(join(root, "scripts/perf-budget.json"), "utf8")), {
    startupMs: flag("startup-ms"),
    rssMb: flag("rss-mb"),
    binaryMb: flag("binary-mb"),
  });
  const problems = await checkSmokeBudgets(sampleSmoke, budgets, args.includes("--confirm-slow-startup"));
  if (problems.length > 0) fail(problems.join("; "));
} catch (error) {
  console.error(`binary smoke failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
console.log("binary smoke ok");
