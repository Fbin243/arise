import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bytesToMb, checkBudgets, overrideBudgets, parseRssKb, readBudgets } from "./binary-metrics.ts";
import { hostTarget, outfileFor } from "./binary-targets.ts";
import { stopSmokeProcess } from "./smoke-process.ts";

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

async function healthy(at: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(at)}/api/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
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
const version = Bun.spawnSync([binary, "version"], { timeout: 10000 });
const packageInfo: unknown = await Bun.file(join(root, "package.json")).json();
if (typeof packageInfo !== "object" || packageInfo === null || !("version" in packageInfo) || typeof packageInfo.version !== "string") {
  fail("root version is missing");
}
const expectedVersion = packageInfo.version;
if (version.exitCode !== 0 || !version.stdout.toString().startsWith(`arise ${String(expectedVersion)} (api `))
  fail(`arise version failed: ${version.stderr.toString()}`);
console.log(version.stdout.toString().trim());

if (Bun.which("opencode", { PATH: BARE_PATH }) !== null) fail(`opencode is installed in ${BARE_PATH}; the smoke must run without it`);

const home = mkdtempSync(join(tmpdir(), "arise-smoke-"));
const cwd = mkdtempSync(join(tmpdir(), "arise-smoke-cwd-"));
const port = freePort();
const webhookPort = freePort();
const started = performance.now();
const log = openSync(join(home, "smoke.log"), "w");
const daemon = Bun.spawn([binary, "daemon"], {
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
  },
  stdout: log,
  stderr: log,
});
let failure: string | undefined;
try {
  const deadline = started + 20000;
  while (!(await healthy(port))) {
    if (daemon.exitCode !== null) fail(`daemon exited with ${String(daemon.exitCode)}: ${readFileSync(join(home, "smoke.log"), "utf8")}`);
    if (performance.now() > deadline) fail("daemon did not become healthy within 20s");
    await Bun.sleep(25);
  }
  const startupMs = performance.now() - started;
  const index = await (await fetch(`http://127.0.0.1:${String(port)}/`, { signal: AbortSignal.timeout(5000) })).text();
  if (!index.includes('id="root"')) fail("dashboard index was not served");
  const token = readFileSync(join(home, "state", "api-token"), "utf8").trim();
  if (!(await authed(port, token, "/api/pipelines")).includes('"code-quest"')) fail("registry has no code-quest pipeline");
  if (!(await authed(port, token, "/api/webhooks")).includes('"github"')) fail("registry has no github webhook");
  await Bun.sleep(idleMs);
  const metrics = { startupMs, rssMb: rssMb(daemon.pid), binaryMb: bytesToMb(statSync(binary).size) };
  console.log(
    `binary ${metrics.binaryMb.toFixed(1)} MB, startup ${metrics.startupMs.toFixed(0)} ms, rss ${metrics.rssMb.toFixed(1)} MB after ${String(idleMs / 1000)}s idle`,
  );
  const problems = checkBudgets(
    metrics,
    overrideBudgets(readBudgets(readFileSync(join(root, "scripts/perf-budget.json"), "utf8")), {
      startupMs: flag("startup-ms"),
      rssMb: flag("rss-mb"),
      binaryMb: flag("binary-mb"),
    }),
  );
  if (problems.length > 0) fail(problems.join("; "));
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
} finally {
  try {
    await stopSmokeProcess(daemon);
  } finally {
    closeSync(log);
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
}
if (failure !== undefined) {
  console.error(`binary smoke failed: ${failure}`);
  process.exit(1);
}
console.log("binary smoke ok");
