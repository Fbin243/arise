import { spawn } from "node:child_process";
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { processLockDeps } from "../packages/server/src/boot/home-lock.ts";
import { journalDir } from "../packages/server/src/upgrade/journal.ts";
import { writePlan } from "../packages/server/src/upgrade/plan.ts";
import { createSim } from "../packages/server/src/upgrade/test-support.ts";
import { retainCleanupEvidence } from "./upgrade-cleanup-diagnostics.ts";
import { stopUpgradeProduct, waitUntil } from "./upgrade-product-running.ts";
import { withFixtureCleanup } from "./fixture-cleanup.ts";

const workerSource = resolve(import.meta.dir, "../packages/server/src/upgrade/worker-main.ts");
const candidateIdentityTimeoutMs = 20_000;

function replace(text: string, before: string, after: string): string {
  if (!text.includes(before)) throw new Error("worker ordering composition boundary changed");
  return text.replace(before, after);
}

function instrumentedSource(instrumentation: string): string {
  let source = readFileSync(workerSource, "utf8").replace(
    /from "(\.[^"]+)"/g,
    (_match: string, path: string) => `from ${JSON.stringify(resolve(dirname(workerSource), path.replace(/\.js$/, ".ts")))}`,
  );
  source = `import { note, publicationBarrier } from ${JSON.stringify(instrumentation)};\n${source}`;
  source = replace(
    source,
    "const release = acquireTransaction(plan);",
    'note("transaction-acquire-begin");\nconst release = acquireTransaction(plan);\nnote("transaction-acquired");',
  );
  source = replace(
    source,
    "writeAtomic(join(journalDir",
    'await publicationBarrier();\nnote("result-write-begin");\nwriteAtomic(join(journalDir',
  );
  source = replace(source, 'return outcome === "committed" ? 0 : 1;', 'note("result-write-end");\nreturn outcome === "committed" ? 0 : 1;');
  return replace(source, "release();", 'note("transaction-release-begin");\nrelease();\nnote("transaction-release-end");');
}

function instrumentationSource(input: { evidence: string; home: string; operation: string }): string {
  return `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const trace = ${JSON.stringify(join(input.evidence, "ordering.jsonl"))};
const home = ${JSON.stringify(input.home)};
const dir = ${JSON.stringify(journalDir(input.home, input.operation))};
function owner(path) {
  if (!existsSync(path)) return null;
  const value = JSON.parse(readFileSync(path, "utf8"));
  return { pid: value.pid, startId: value.startId, operation: value.operation };
}
export function note(stage, error) {
  const ps = Bun.spawnSync(["/bin/ps", "-o", "pid=,ppid=,pgid=,stat=,lstart=", "-p", String(process.pid)]);
  const startId = Bun.spawnSync(["/bin/ps", "-o", "lstart=", "-p", String(process.pid)]).stdout.toString().trim();
  const entry = { stage, at: Date.now(), pid: process.pid, startId,
    ps: ps.stdout.toString().slice(0, 512), result: existsSync(dir + "/result.json"),
    resultTemp: existsSync(dir + "/result.json.tmp-" + process.pid),
    transaction: owner(home + "/state/upgrade.lock"),
    exception: error instanceof Error ? { name: error.name, message: error.message.slice(0, 160), code: error.code ?? null } : null };
  if (existsSync(trace) && readFileSync(trace).length > 32768) throw new Error("fixture trace exceeded bound");
  appendFileSync(trace, JSON.stringify(entry) + "\\n", { mode: 0o600 });
}
export async function publicationBarrier() {
  note("terminal-visible");
  await new Promise((resolve, reject) => {
    const expired = setTimeout(() => reject(new Error("fixture publication release timed out")), 20_000);
    process.once("message", value => {
      clearTimeout(expired);
      if (value?.type !== "publication-release") reject(new Error("invalid fixture publication release"));
      else resolve();
    });
    if (typeof process.send !== "function") {
      clearTimeout(expired);
      reject(new Error("fixture IPC channel missing"));
      return;
    }
    process.send({ type: "publication-ready" }, error => {
      if (error) { clearTimeout(expired); reject(error); }
    });
  });
}
`;
}

interface WorkerExit {
  code: number | null;
  signal: string | null;
  error?: string;
}

export async function awaitWorkerReady(ready: Promise<void>, exited: Promise<WorkerExit>, timeoutMs = 30_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`fixture startup timed out before publication-ready (${timeoutMs} ms)`)), timeoutMs);
  });
  try {
    await Promise.race([
      ready,
      expired,
      exited.then((exit) => {
        throw new Error(
          `fixture worker exited before readiness: code=${String(exit.code)} signal=${exit.signal ?? "none"} ${exit.error ?? ""}`,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function readiness(worker: ReturnType<typeof spawn>): Promise<void> {
  return new Promise<void>((resolveReady, reject) => {
    worker.on("message", (message: unknown) => {
      if (typeof message !== "object" || message === null) return;
      const fields = Object.fromEntries(Object.entries(message));
      if (fields["type"] === "publication-ready") resolveReady();
      if (fields["type"] === "worker-error") {
        const detail = fields["message"];
        reject(new Error(typeof detail === "string" ? detail.slice(0, 160) : "fixture worker startup failed"));
      }
    });
  });
}

function startWorker(input: { root: string; planFile: string; evidence: string; module: string }) {
  const instrumentation = join(input.root, "instrumentation.ts");
  const runner = join(input.root, "runner.ts");
  writeFileSync(
    runner,
    `import { note } from ${JSON.stringify(instrumentation)};
note("worker-start");
try {
  note("module-import-begin");
  const { workerMain } = await import(${JSON.stringify(input.module)});
  note("module-import-end");
  const code = await workerMain([${JSON.stringify(input.planFile)}]); note("worker-return"); process.exit(code);
} catch (error) {
  note("worker-exception", error);
  const message = error instanceof Error ? error.message.slice(0, 160) : "fixture worker failed";
  process.stderr.write(message + "\\n");
  if (typeof process.send === "function") {
    process.send({ type: "worker-error", message }, failure => {
      if (failure) process.stderr.write("fixture error reporting IPC failed\\n");
      process.exit(1);
    });
  } else process.exit(1);
}\n`,
    { mode: 0o600 },
  );
  const log = openSync(join(input.root, "home", "logs", "upgrade-worker.log"), "a", 0o600);
  try {
    const worker = spawn(process.execPath, [runner], {
      cwd: input.root,
      env: { PATH: "/usr/bin:/bin", HOME: input.root, TMPDIR: input.root },
      detached: true,
      stdio: ["ignore", log, log, "ipc"],
    });
    worker.once("spawn", () => {
      if (worker.pid !== undefined)
        parentStage(input.evidence, "worker-spawned", { pid: worker.pid, startId: processLockDeps.startId(worker.pid) });
    });
    const exited = new Promise<WorkerExit>((resolveExit) => {
      worker.once("error", (error) => {
        parentStage(input.evidence, `worker-spawn-error:${error.message.slice(0, 160)}`);
        resolveExit({ code: null, signal: null, error: error.message.slice(0, 160) });
      });
      worker.once("exit", (code, signal) => {
        parentStage(input.evidence, `worker-exit:code=${String(code)}:signal=${signal ?? "none"}`);
        resolveExit({ code, signal });
      });
    });
    return { worker, exited, ready: readiness(worker) };
  } finally {
    closeSync(log);
  }
}

function parentStage(evidence: string, stage: string, identity?: { pid: number; startId: string }): void {
  const ps = identity === undefined ? null : Bun.spawnSync(["/bin/ps", "-o", "pid=,ppid=,pgid=,stat=,lstart=", "-p", String(identity.pid)]);
  const processIdentity = identity === undefined ? null : { ...identity, ps: ps?.stdout.toString().slice(0, 512) };
  appendFileSync(join(evidence, "ordering.jsonl"), `${JSON.stringify({ stage, at: Date.now(), processIdentity })}\n`, { mode: 0o600 });
}

export async function runOrderingFixture(): Promise<{ evidence: string; workerExit: number | null }> {
  const sim = createSim();
  const evidence = `${sim.root}-ordering-evidence`;
  mkdirSync(evidence, { mode: 0o700 });
  mkdirSync(join(sim.home, "logs"), { mode: 0o700 });
  const candidate = Bun.spawn([process.execPath, "-e", 'process.on("SIGTERM", () => process.exit(0)); setInterval(() => {}, 1000);'], {
    env: { PATH: "/usr/bin:/bin", HOME: sim.root, TMPDIR: sim.root },
    stdout: "ignore",
    stderr: "ignore",
  });
  let child: ReturnType<typeof startWorker> | undefined;
  return await withFixtureCleanup(
    async () => {
      await waitUntil(() => processLockDeps.startId(candidate.pid) !== "", "candidate identity", candidateIdentityTimeoutMs);
      const startId = processLockDeps.startId(candidate.pid);
      sim.journal.append("worker-ready");
      sim.journal.append("candidate-started", { pid: candidate.pid, startId });
      sim.journal.append("rolled-back");
      const planFile = writePlan(sim.plan);
      const instrumentation = join(sim.root, "instrumentation.ts");
      writeFileSync(instrumentation, instrumentationSource({ evidence, home: sim.home, operation: sim.plan.id }));
      const module = join(sim.root, "worker-main.ts");
      writeFileSync(module, instrumentedSource(instrumentation));
      const running = startWorker({ root: sim.root, planFile, evidence, module });
      child = running;
      await awaitWorkerReady(running.ready, running.exited);
      const trace = readFileSync(join(evidence, "ordering.jsonl"), "utf8");
      if (!trace.includes('"stage":"terminal-visible"')) throw new Error("missing terminal trace");
      if (processLockDeps.startId(candidate.pid) !== startId) throw new Error("candidate identity changed before cleanup");
      parentStage(evidence, "cleanup-begin", { pid: candidate.pid, startId });
      const cleanup = stopUpgradeProduct(sim.home, candidate, sim.plan.id);
      await candidate.exited;
      parentStage(evidence, "candidate-exited");
      parentStage(evidence, "barrier-release");
      await new Promise<void>((resolveRelease, reject) => {
        running.worker.send({ type: "publication-release" }, (error) => {
          if (error) reject(error);
          else resolveRelease();
        });
      });
      await cleanup;
      parentStage(evidence, "cleanup-finished");
      const exit = await running.exited;
      return { evidence, workerExit: exit.code };
    },
    async () => {
      if (candidate.exitCode === null && candidate.signalCode === null) candidate.kill("SIGTERM");
      await candidate.exited;
      if (child !== undefined) {
        if (child.worker.exitCode === null && child.worker.signalCode === null) {
          parentStage(evidence, "fixture-worker-stop");
          child.worker.kill("SIGTERM");
        }
        await child.exited;
      }
      try {
        retainCleanupEvidence({ home: sim.home, dest: sim.plan.dest, evidence, operation: sim.plan.id, redactions: [] });
      } finally {
        rmSync(sim.root, { recursive: true, force: true });
      }
    },
  );
}
