import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { processAlive } from "../boot/parent-watch.js";
import { liveHolder } from "../boot/home-lock.js";
import type { Vars } from "../boot/env.js";
import type { Child, Plan, WorkerPorts } from "./worker-types.js";

export const OPERATION_ENV = "ARISE_UPGRADE_OPERATION";
export const NONCE_ENV = "ARISE_UPGRADE_NONCE";

const ReadinessSchema = z.object({
  phase: z.enum(["running", "draining", "maintenance"]),
  operation: z.string().nullable(),
  proof: z.string().nullable(),
  bootId: z.string(),
  productVersion: z.string(),
  buildId: z.string(),
  schemaIndex: z.number(),
  integrity: z.string(),
  problems: z.array(z.string()),
  assetsOk: z.boolean(),
});

function tokenOf(plan: Plan, vars: Vars): string {
  const override = vars["ARISE_API_TOKEN"];
  if (override !== undefined && override !== "") return override;
  return readFileSync(join(plan.home, "state", "api-token"), "utf8").trim();
}

function signal(pid: number, name: "SIGTERM" | "SIGKILL"): void {
  try {
    process.kill(pid, name);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

function childOf(pid: number): Child {
  return { pid, alive: () => processAlive(pid), kill: (name) => signal(pid, name) };
}

function daemonEnv(plan: Plan, vars: Vars, operation: string | null): Record<string, string> {
  const env: Record<string, string> = { ...vars, ARISE_HOME: plan.home };
  delete env["ARISE_PARENT_PID"];
  delete env[OPERATION_ENV];
  delete env[NONCE_ENV];
  if (operation !== null) {
    env[OPERATION_ENV] = operation;
    env[NONCE_ENV] = plan.nonce;
  }
  return env;
}

async function jsonOf(call: (path: string) => Promise<Response>, path: string): Promise<unknown> {
  try {
    const res = await call(path);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export function realPorts(plan: Plan, vars: Vars): WorkerPorts {
  const call = async (path: string, init: RequestInit = {}): Promise<Response> =>
    await fetch(`${plan.apiBase}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${tokenOf(plan, vars)}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(3000),
    });
  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    lockHeld: () => liveHolder(plan.home) !== undefined,
    spawn(binary, operation) {
      mkdirSync(join(plan.home, "logs"), { recursive: true });
      const log = openSync(join(plan.home, "logs", `upgrade-${plan.id}.log`), "a", 0o600);
      const proc = Bun.spawn([binary, "daemon"], {
        env: daemonEnv(plan, vars, operation),
        cwd: process.cwd(),
        stdin: "ignore",
        stdout: log,
        stderr: log,
      });
      proc.unref();
      closeSync(log);
      return childOf(proc.pid);
    },
    adopt: (pid) => (processAlive(pid) ? childOf(pid) : undefined),
    async readiness() {
      const parsed = ReadinessSchema.safeParse(await jsonOf(call, "/api/upgrade/readiness"));
      return parsed.success ? parsed.data : undefined;
    },
    async commit() {
      try {
        const res = await call("/api/upgrade/commit", { method: "POST", body: JSON.stringify({ operation: plan.id, nonce: plan.nonce }) });
        return res.ok;
      } catch {
        return false;
      }
    },
    async hold() {
      await call("/api/upgrade/hold", { method: "POST", body: JSON.stringify({ operation: plan.id, nonce: plan.nonce }) });
    },
  };
}
