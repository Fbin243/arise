import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquireHomeLock } from "../boot/home-lock.js";
import { Journal, journalDir } from "./journal.js";
import { createSim } from "./test-support.js";
import { writePlan } from "./plan.js";
import { workerMain } from "./worker-main.js";
import { childOf, NONCE_ENV, OPERATION_ENV, realPorts, workerToken } from "./worker-ports.js";
import type { ProcessObservation } from "@arise/sdk/process";
import { proofOf } from "./worker-types.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

function fixture(handler: (req: Request) => Response | Promise<Response>) {
  const sim = createSim();
  cleanups.push(() => rmSync(sim.root, { recursive: true, force: true }));
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler });
  cleanups.push(() => void server.stop(true));
  const plan = { ...sim.plan, apiBase: `http://127.0.0.1:${String(server.port)}` };
  return { sim, plan };
}

const body = (over: Record<string, unknown> = {}) => ({
  phase: "maintenance",
  operation: "op1",
  proof: proofOf("nonce-1", "boot-1"),
  bootId: "boot-1",
  productVersion: "1.1.0",
  buildId: "build-new",
  schemaIndex: 20,
  integrity: "ok",
  problems: [],
  assetsOk: true,
  ...over,
});

describe("realPorts over HTTP", () => {
  test("reads readiness with the stored API token and parses it strictly", async () => {
    const seen: string[] = [];
    const { plan } = fixture((req) => {
      seen.push(`${req.method} ${new URL(req.url).pathname} ${req.headers.get("authorization") ?? ""}`);
      return Response.json(body());
    });
    const ports = realPorts(plan, {}, null);
    expect((await ports.readiness())?.buildId).toBe("build-new");
    expect(seen).toEqual(["GET /api/upgrade/readiness Bearer tok"]);
  });

  test("prefers an explicit token from the environment", async () => {
    const seen: string[] = [];
    const { plan } = fixture((req) => {
      seen.push(req.headers.get("authorization") ?? "");
      return Response.json(body());
    });
    await realPorts(plan, { ARISE_API_TOKEN: "env-token" }).readiness();
    expect(seen).toEqual(["Bearer env-token"]);
  });

  test("anything but a valid ready answer is undefined", async () => {
    const bad = fixture(() => Response.json({ nope: true }));
    expect(await realPorts(bad.plan, {}, null).readiness()).toBeUndefined();
    const err = fixture(() => new Response("x", { status: 503 }));
    expect(await realPorts(err.plan, {}, null).readiness()).toBeUndefined();
    const down = fixture(() => Response.json(body()));
    expect(await realPorts({ ...down.plan, apiBase: "http://127.0.0.1:1" }, {}, null).readiness()).toBeUndefined();
  });

  test("commit and hold post the operation and nonce", async () => {
    const calls: string[] = [];
    const { plan } = fixture(async (req) => {
      calls.push(`${new URL(req.url).pathname} ${await req.text()}`);
      return Response.json({ ok: true });
    });
    const ports = realPorts(plan, {}, null);
    expect(await ports.commit()).toBe(true);
    await ports.hold();
    expect(calls).toEqual([
      `/api/upgrade/commit ${JSON.stringify({ operation: "op1", nonce: "nonce-1" })}`,
      `/api/upgrade/hold ${JSON.stringify({ operation: "op1", nonce: "nonce-1" })}`,
    ]);
    const refused = fixture(() => new Response("no", { status: 409 }));
    expect(await realPorts(refused.plan, {}, null).commit()).toBe(false);
    await expect(realPorts(refused.plan, {}, null).hold()).rejects.toThrow("acknowledge maintenance");
    expect(await realPorts({ ...refused.plan, apiBase: "http://127.0.0.1:1" }, {}, null).commit()).toBe(false);
  });
});

describe("realPorts processes", () => {
  const waitMs = 30_000;
  const testTimeout = 2 * waitMs + 5_000;

  test("each liveness observation uses one identity query and unknown identities never authorize signalling or restoration", () => {
    const identity = { pid: 900000, startId: "original", groupId: 900000 };
    let observation: ProcessObservation = { status: "alive", identity };
    let queries = 0;
    const child = childOf(identity.pid, identity.startId, () => {
      queries++;
      return observation;
    });
    queries = 0;
    expect(child.alive()).toBe(true);
    expect(queries).toBe(1);
    observation = { status: "unknown" };
    expect(child.alive()).toBe(true);
    expect(child.stopped?.()).toBe(false);
    expect(() => child.kill("SIGKILL")).not.toThrow();
    expect(queries).toBe(4);
    observation = { status: "alive", identity: { ...identity, startId: "reused" } };
    expect(child.alive()).toBe(false);
    expect(() => child.kill("SIGKILL")).not.toThrow();
    observation = { status: "dead" };
    expect(child.alive()).toBe(false);
  });

  function script(sim: ReturnType<typeof createSim>, text: string): string {
    const file = join(sim.root, "fake-daemon");
    writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    chmodSync(file, 0o755);
    return file;
  }

  async function until<T>(read: () => T | undefined, description: string): Promise<T> {
    const deadline = performance.now() + waitMs;
    for (;;) {
      const value = read();
      if (value !== undefined) return value;
      if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${description}`);
      await Bun.sleep(50);
    }
  }

  function readLine(file: string): Promise<string> {
    return until(() => {
      const output = existsSync(file) ? readFileSync(file, "utf8") : "";
      return output.endsWith("\n") ? output.trim() : undefined;
    }, `complete daemon output at ${file}`);
  }

  test(
    "a maintenance daemon gets the operation and nonce, never the desktop parent, and runs detached with its own log",
    async () => {
      const { sim, plan } = fixture(() => Response.json(body()));
      rmSync(join(sim.home, "state", "api-token"));
      const token = await workerToken(
        plan,
        {},
        {
          get: () => Promise.resolve("vault-token"),
          set: () => Promise.reject(new Error("must not write")),
        },
      );
      const out = join(sim.root, "env.txt");
      const pgid = join(sim.root, "group.txt");
      const file = script(
        sim,
        `echo "$ARISE_HOME|$${OPERATION_ENV}|$${NONCE_ENV}|$ARISE_PARENT_PID|$1|$ARISE_API_TOKEN" > "${out}"\nps -o pgid= -p $$ > "${pgid}"\nexec sleep 60`,
      );
      const ports = realPorts(plan, { ARISE_PARENT_PID: "4242", EXTRA: "kept", ARISE_API_TOKEN: token });
      const child = await ports.spawn(file, "op1");
      cleanups.push(() => child.kill("SIGKILL"));
      const [env, group] = await Promise.all([readLine(out), readLine(pgid)]);
      expect(Number(group)).toBeGreaterThan(1);
      expect(env).toBe(`${sim.home}|op1|nonce-1|${group}|daemon|vault-token`);
      expect(existsSync(join(sim.home, "state", "api-token"))).toBe(false);
      expect(child.alive()).toBe(true);
      expect(child.stopped?.()).toBe(false);
      expect(ports.adopt(child.pid)).toBeUndefined();
      child.kill("SIGTERM");
      await until(() => child.stopped?.() || undefined, "the detached daemon process group to stop");
      expect(existsSync(join(sim.home, "logs", "upgrade-op1.log"))).toBe(true);
      expect(ports.adopt(2 ** 22 + 999)).toBeUndefined();
      child.kill("SIGTERM");
    },
    testTimeout,
  );

  test("lock state follows the live daemon holder", () => {
    const { sim, plan } = fixture(() => Response.json(body()));
    const ports = realPorts(plan, {});
    expect(ports.lockHeld()).toBe(false);
    const lock = acquireHomeLock(sim.home, process.pid);
    expect(ports.lockHeld()).toBe(true);
    if (lock.ok) lock.release();
    expect(ports.sleep(1)).resolves.toBeUndefined();
    expect(ports.now()).toBeGreaterThan(0);
  });
});

describe("workerMain", () => {
  test("a finished journal is reported without side effects, and a missing plan is a usage error", async () => {
    const sim = createSim();
    cleanups.push(() => rmSync(sim.root, { recursive: true, force: true }));
    expect(await workerMain([])).toBe(2);
    new Journal(journalDir(sim.home, sim.plan.id)).append("committed");
    const path = writePlan(sim.plan);
    expect(await workerMain([path], {})).toBe(0);
    expect(JSON.parse(readFileSync(join(journalDir(sim.home, sim.plan.id), "result.json"), "utf8"))).toEqual({ outcome: "committed" });
    rmSync(join(journalDir(sim.home, sim.plan.id), "journal.jsonl"));
    new Journal(journalDir(sim.home, sim.plan.id)).append("aborted", { code: "x", message: "y" });
    expect(await workerMain([path], {})).toBe(1);
  });
});
