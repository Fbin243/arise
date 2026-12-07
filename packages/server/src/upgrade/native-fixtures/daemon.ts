import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquireHomeLock, processLockDeps } from "../../boot/home-lock.js";
import { readProcessEnv } from "../../boot/env.js";
import { proofOf, type Readiness } from "../worker-types.js";
import { spawnManaged } from "@arise/sdk/managed-process";
import { processSupervisorMain } from "@arise/sdk/process-supervisor";

declare const NATIVE_VERSION: string;

if (process.argv[2] === "__arise-process-supervisor") process.exit(await processSupervisorMain());

const vars = readProcessEnv();
const control = vars["NATIVE_CONTROL"] ?? "";
const home = vars["ARISE_HOME"] ?? "";
const mode = readFileSync(join(control, "mode"), "utf8");

function record(role: string, startId = processLockDeps.startId(process.pid)): void {
  appendFileSync(join(control, "processes"), `${JSON.stringify({ pid: process.pid, startId, role })}\n`);
}

if (process.argv[2] === "orphan") {
  record("orphan");
  writeFileSync(join(control, "orphan-ready"), String(process.pid));
  setInterval(() => {}, 1000);
} else {
  await daemon();
}

async function daemon(): Promise<void> {
  const acquired = acquireHomeLock(home, process.pid);
  if (!acquired.ok) {
    process.stderr.write(`native home ownership unavailable: ${JSON.stringify(acquired)}\n`);
    process.exit(21);
  }
  record(NATIVE_VERSION, acquired.holder.startId);
  writeFileSync(join(control, `${NATIVE_VERSION}-input`), readFileSync(join(home, "state", "data.txt"), "utf8"));
  const stop = () => {
    acquired.release();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  if (NATIVE_VERSION === "new") writeFileSync(join(home, "state", "data.txt"), "migrated");
  if (NATIVE_VERSION === "new" && mode === "migration-exit") {
    writeFileSync(join(home, "arise.db"), "native interrupted migration");
    writeFileSync(join(home, "arise.db-wal"), "native candidate wal evidence");
    acquired.release();
    process.exit(23);
  }
  if (NATIVE_VERSION === "new" && mode === "orphan") {
    const orphan = await spawnManaged([process.execPath, "orphan"], { env: vars, output: "ignore" });
    await orphan.stdin.end();
    while (!existsSync(join(control, "orphan-ready"))) await Bun.sleep(10);
    acquired.release();
    process.exit(24);
  }
  serve();
}

function serve(): void {
  let running = vars["ARISE_UPGRADE_OPERATION"] === undefined;
  let committed = false;
  Bun.serve({
    hostname: "127.0.0.1",
    port: Number(readFileSync(join(control, "port"), "utf8")),
    fetch(request) {
      if (request.headers.get("authorization") !== "Bearer native-token") return new Response(null, { status: 401 });
      const path = new URL(request.url).pathname;
      if (path.endsWith("/commit")) {
        running = true;
        committed = true;
        acceptWork();
        return new Response(null, { status: mode.startsWith("ambiguous") ? 503 : 200 });
      }
      if (path.endsWith("/hold")) {
        if (mode === "ambiguous-unreachable") return new Response(null, { status: 503 });
        running = false;
        writeFileSync(join(control, "held"), "maintenance");
        return new Response(null, { status: 200 });
      }
      if (unavailable(committed)) return new Response(null, { status: 503 });
      return Response.json(readiness(running));
    },
  });
}

function acceptWork(): void {
  writeFileSync(join(home, "state", "data.txt"), `${NATIVE_VERSION}-accepted-work`);
  if (NATIVE_VERSION === "old" && mode === "old-enable-exit") process.exit(25);
}

function unavailable(committed: boolean): boolean {
  return (mode.startsWith("ambiguous") && committed) || (NATIVE_VERSION === "new" && mode === "readiness-timeout");
}

function readiness(running: boolean): Readiness {
  const operation = vars["ARISE_UPGRADE_OPERATION"] ?? null;
  const nonce = vars["ARISE_UPGRADE_NONCE"] ?? "";
  const bootId = `native-${String(process.pid)}`;
  const old = NATIVE_VERSION === "old";
  const faults: Record<string, Partial<Readiness>> = {
    "wrong-build": { buildId: "unexpected-build" },
    "wrong-schema": { schemaIndex: 99 },
    "wrong-proof": { proof: "unexpected-proof" },
    "bad-integrity": { integrity: "fixture-integrity-fault" },
    "new-problems": { problems: ["fixture-registry-fault"] },
  };
  return {
    phase: running ? "running" : "maintenance",
    operation,
    proof: proofOf(nonce, bootId),
    bootId,
    productVersion: old ? "1.0.0" : "1.1.0",
    buildId: old ? "native-old" : "native-new",
    schemaIndex: old ? 1 : 2,
    integrity: "ok",
    problems: [],
    assetsOk: old || (mode !== "bad-readiness" && mode !== "old-enable-exit"),
    ...(old ? {} : faults[mode]),
  };
}
