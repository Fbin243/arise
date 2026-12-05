import { copyFileSync, existsSync, mkdirSync, openSync, closeSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processLockDeps } from "../packages/server/src/boot/home-lock.ts";
import { journalDir, listOperations, readEvents } from "../packages/server/src/upgrade/journal.ts";
import { prepareRuntime, reservePort } from "./running-product-fixture.ts";

export async function waitUntil(check: () => Promise<boolean> | boolean, label: string, within = 60_000): Promise<void> {
  const deadline = Date.now() + within;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(50);
  }
  throw new Error(`product fixture timed out: ${label}`);
}

export async function launchUpgradeProduct(binary: string, root: string, { slowWorker = false, postcommitFault = false } = {}) {
  const osHome = join(root, "os-home");
  const home = join(osHome, "data");
  const bin = join(osHome, "bin");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(bin, { mode: 0o700 });
  const dest = join(bin, "arise");
  copyFileSync(binary, dest);
  writeFileSync(join(bin, ".arise-install.json"), JSON.stringify({ schema: 1, source: "install.sh", version: "0.9.0" }));
  const runtime = await prepareRuntime(root, osHome);
  const port = await reservePort();
  let webhook = await reservePort();
  while (webhook === port) webhook = await reservePort();
  const token = crypto.randomUUID();
  const log = openSync(join(root, "initial-daemon.log"), "a", 0o600);
  const child = Bun.spawn([dest, "daemon"], {
    cwd: osHome,
    env: {
      HOME: osHome,
      XDG_CONFIG_HOME: join(osHome, ".config"),
      XDG_DATA_HOME: join(osHome, ".local/share"),
      TMPDIR: root,
      PATH: `${runtime}:/usr/bin:/bin`,
      ARISE_HOME: home,
      ARISE_PORT: String(port),
      ARISE_WEBHOOK_PORT: String(webhook),
      ARISE_API_TOKEN: token,
      ARISE_TUNNEL: "none",
      GITHUB_TOKEN: "fixture-only-not-a-credential",
      ...(slowWorker ? { ARISE_FIXTURE_SLOW_WORKER: "1" } : {}),
      ...(postcommitFault ? { ARISE_FIXTURE_POSTCOMMIT_FAULT: "1" } : {}),
    },
    stdout: log,
    stderr: log,
    timeout: 240_000,
  });
  closeSync(log);
  const url = `http://127.0.0.1:${String(port)}`;
  const call = async (path: string, body?: unknown, method = "POST") => {
    try {
      return await fetch(`${url}/api${path}`, {
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { method, body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(path === "/upgrade/apply" ? 90_000 : 3000),
      });
    } catch (error) {
      throw new Error(`fixture HTTP ${path} failed`, { cause: error });
    }
  };
  return {
    home,
    dest,
    url,
    call,
    child,
    diagnosticRedactions: [token],
    stop: (operation?: string) => stopUpgradeProduct(home, child, operation),
  };
}

interface FixtureChild {
  exitCode: number | null;
  signalCode: string | null;
  exited: Promise<number>;
  kill(signal: "SIGTERM"): void;
}

export async function stopUpgradeProduct(home: string, child: FixtureChild, operation?: string): Promise<void> {
  const operations = operation === undefined ? listOperations(home) : [operation];
  for (const id of operations) await stopCandidates(home, id);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  await child.exited;
  for (const id of operations) {
    const dir = journalDir(home, id);
    if (readEvents(dir).some((event) => event.type === "worker-ready")) {
      await waitUntil(() => existsSync(join(dir, "result.json")), "worker cleanup", 15_000);
    }
  }
}

async function stopCandidates(home: string, operation: string): Promise<void> {
  for (const event of readEvents(journalDir(home, operation))) {
    if (event.type !== "candidate-started") continue;
    const pid = event.data["pid"];
    const startId = event.data["startId"];
    if (typeof pid !== "number" || typeof startId !== "string" || processLockDeps.startId(pid) !== startId) continue;
    process.kill(pid, "SIGTERM");
    await waitUntil(() => processLockDeps.startId(pid) !== startId, "owned candidate exit", 15_000);
  }
}
