import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bytesToMb, checkSmokeBudgets, type Metrics, overrideBudgets, parseRssKb, readBudgets } from "./binary-metrics.ts";
import { hostTarget, outfileFor } from "./binary-targets.ts";
import { readSmokeVersion, stopSmokeProcess } from "./smoke-process.ts";
import { POLL_INTERVAL_MS, PROBE_TIMEOUT_MS, SmokeStartupProfile } from "./smoke-startup-profile.ts";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const BARE_PATH = "/usr/bin:/bin";
const idleMs = Number(flag("idle") ?? 3) * 1000;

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

async function healthy(at: number, profile: SmokeStartupProfile | undefined): Promise<boolean> {
  const begin = profile === undefined ? 0 : performance.now();
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${String(at)}/api/health`, { signal });
    if (profile !== undefined) profile.probe(begin, performance.now(), res.status);
    return res.ok;
  } catch {
    if (profile !== undefined) profile.probe(begin, performance.now(), signal.aborted ? "timeout" : "transport-error");
    return false;
  }
}

interface Launch {
  port: number;
  home: string;
  started: number;
  profile: SmokeStartupProfile | undefined;
}

async function waitForHealth(launch: Launch, daemon: Bun.Subprocess): Promise<number> {
  const deadline = launch.started + 20000;
  while (!(await healthy(launch.port, launch.profile))) {
    if (daemon.exitCode !== null) {
      const detail = launch.profile === undefined ? `: ${readFileSync(join(launch.home, "smoke.log"), "utf8")}` : "";
      fail(`daemon exited with ${String(daemon.exitCode)}${detail}`);
    }
    if (performance.now() > deadline) fail("daemon did not become healthy within 20s");
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  const elapsed = performance.now() - launch.started;
  launch.profile?.observed(daemon.pid, elapsed);
  return elapsed;
}

async function authed(at: number, token: string, route: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${String(at)}${route}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) fail(`GET ${route} returned ${String(res.status)}`);
  return res.text();
}

function rssMb(pid: number): number {
  const res = Bun.spawnSync(["ps", "-o", "rss=", "-p", String(pid)]);
  return parseRssKb(res.stdout.toString()) / 1024;
}

if (!args.includes("--no-build")) {
  const build = Bun.spawnSync(["bun", "scripts/build-binary.ts", "--host"], { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (build.exitCode !== 0) fail("build failed");
}

const binary = resolve(root, flag("binary") ?? outfileFor(hostTarget()));
const packageInfo: unknown = await Bun.file(join(root, "package.json")).json();
function expectedVersion(pkg: unknown): string {
  if (typeof pkg === "object" && pkg !== null && "version" in pkg && typeof pkg.version === "string") return pkg.version;
  return fail("root version is missing");
}

function checkVersion(): number {
  const start = performance.now();
  console.log(readSmokeVersion(binary, expectedVersion(packageInfo)));
  return performance.now() - start;
}

async function measureDaemon(launch: Launch, daemon: Bun.Subprocess): Promise<Metrics> {
  const { port, home } = launch;
  const startupMs = await waitForHealth(launch, daemon);
  const index = await (await fetch(`http://127.0.0.1:${String(port)}/`, { signal: AbortSignal.timeout(5000) })).text();
  if (!index.includes('id="root"')) fail("dashboard index was not served");
  const token = readFileSync(join(home, "state", "api-token"), "utf8").trim();
  if (!(await authed(port, token, "/api/pipelines")).includes('"code-quest"')) fail("registry has no code-quest pipeline");
  if (!(await authed(port, token, "/api/webhooks")).includes('"github"')) fail("registry has no github webhook");
  await Bun.sleep(idleMs);
  return { startupMs, rssMb: rssMb(daemon.pid), binaryMb: bytesToMb(statSync(binary).size) };
}

async function launchDaemon(home: string, profile?: SmokeStartupProfile): Promise<Metrics> {
  const cwd = mkdtempSync(join(tmpdir(), "arise-smoke-cwd-"));
  const port = freePort();
  const webhookPort = freePort();
  const log = openSync(join(home, "smoke.log"), "w");
  let daemon: Bun.Subprocess | undefined;
  try {
    profile?.beforeLaunch();
    const launchNs = profile === undefined ? undefined : process.hrtime.bigint().toString();
    const started = performance.now();
    daemon = Bun.spawn([binary, "daemon"], {
      cwd,
      env: {
        ...inherited(Bun.env),
        HOME: home,
        ARISE_HOME: home,
        ARISE_PORT: String(port),
        ARISE_WEBHOOK_PORT: String(webhookPort),
        ARISE_TUNNEL: "none",
        GITHUB_TOKEN: "smoke-token",
        PATH: BARE_PATH,
        ...(profile?.childPath === undefined ? {} : { ARISE_STARTUP_PROFILE: profile.childPath }),
      },
      stdout: log,
      stderr: log,
    });
    if (profile !== undefined && launchNs !== undefined) {
      profile.spawnReturnedMs = performance.now();
      profile.launch = { ns: launchNs, ms: started };
    }
    const metrics = await measureDaemon({ port, home, started, profile }, daemon);
    reportSample(metrics);
    return metrics;
  } finally {
    try {
      if (daemon !== undefined) await stopSmokeProcess(daemon);
    } finally {
      closeSync(log);
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}

async function sampleSmoke(sample: number): Promise<Metrics> {
  if (sample > 1) console.log(`confirming startup budget with fresh daemon (${sample - 1}/2)`);
  const home = mkdtempSync(join(tmpdir(), "arise-smoke-"));
  try {
    return await launchDaemon(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

async function diagnose(dir: string): Promise<Metrics> {
  const daemonFirst = args.includes("--profile-daemon-first");
  const trace = !args.includes("--profile-control");
  const fresh = new SmokeStartupProfile(dir, "fresh", trace);
  const home = mkdtempSync(join(tmpdir(), "arise-smoke-"));
  try {
    if (!daemonFirst) fresh.versionMs = checkVersion();
    const measured = await launchDaemon(home, fresh);
    const versionMs = daemonFirst ? checkVersion() : fresh.versionMs;
    if (trace) {
      const warm = new SmokeStartupProfile(dir, "warm", true);
      try {
        warm.versionMs = versionMs;
        await launchDaemon(home, warm);
      } finally {
        warm.save();
      }
    }
    return measured;
  } finally {
    rmSync(home, { recursive: true, force: true });
    fresh.save();
  }
}

function reportSample(metrics: Metrics): void {
  console.log(
    `binary ${metrics.binaryMb.toFixed(1)} MB, startup ${metrics.startupMs.toFixed(0)} ms, rss ${metrics.rssMb.toFixed(1)} MB after ${String(idleMs / 1000)}s idle`,
  );
}

try {
  const budgets = overrideBudgets(readBudgets(readFileSync(join(root, "scripts/perf-budget.json"), "utf8")), {
    startupMs: flag("startup-ms"),
    rssMb: flag("rss-mb"),
    binaryMb: flag("binary-mb"),
  });
  const profileDir = flag("startup-profile");
  const confirms = args.includes("--confirm-slow-startup");
  if (profileDir === undefined) checkVersion();
  if (Bun.which("opencode", { PATH: BARE_PATH }) !== null) fail(`opencode is installed in ${BARE_PATH}; the smoke must run without it`);
  if (profileDir !== undefined && confirms) fail("startup profiling cannot confirm a slow start");
  const problems = await checkSmokeBudgets(profileDir === undefined ? sampleSmoke : () => diagnose(resolve(profileDir)), budgets, confirms);
  if (problems.length > 0) fail(problems.join("; "));
} catch (error) {
  console.error(`binary smoke failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
console.log("binary smoke ok");
