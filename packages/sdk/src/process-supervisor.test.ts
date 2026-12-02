import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processSupervisorArgv, processSupervisorMain, type SupervisorDeps } from "./process-supervisor.js";
import { openProcessLedger, publishProcessRecord, type ProcessRecord } from "./process-ledger.js";
import type { ProcessObservation } from "./process-identity.js";

test("a supervisor rejects malformed registration before starting user code", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-supervisor-"));
  const child = Bun.spawn(processSupervisorArgv(), { detached: true, stdout: "ignore", stderr: "pipe", ipc: () => undefined });
  try {
    child.send({ root, command: ["touch", join(root, "executed")], owner: { pid: -1 } });
    expect(await child.exited).toBe(1);
    expect(readdirSync(root)).toEqual([]);
  } finally {
    child.kill("SIGKILL");
    await child.exited;
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const entry: ProcessRecord = {
    version: 1,
    id: "782d309e-e773-4ce4-9285-be5d1a366bd5",
    createdAt: 0,
    owner: { pid: 101, startId: "owner", groupId: 100 },
    process: { pid: 202, startId: "child", groupId: 202 },
  };
  const messages: object[] = [];
  const signals: string[] = [];
  const input = { command: ["echo", "secret"], root: "/private/ledger", owner: entry.owner };
  const receives: unknown[] = [input, { type: "ack", id: entry.id }];
  const hooks = { stop: (): void => undefined, check: (): void => undefined, kill: (): void => undefined, cancelled: false };
  let launched = false;
  const deps: SupervisorDeps = {
    pid: 202,
    probe: (pid) => ({ status: "alive", identity: pid === 101 ? entry.owner : entry.process }),
    register: (root, owner, child) => {
      expect({ root, owner, child }).toEqual({ root: input.root, owner: entry.owner, child: entry.process });
      return entry;
    },
    send: async (message) => {
      messages.push(message);
      return true;
    },
    receive: async () => receives.shift(),
    launch: (command, options) => {
      expect(command).toEqual(input.command);
      expect(options).toEqual({ argv0: undefined, output: "pipe", parent: entry.process });
      expect(messages).toEqual([{ type: "registered", entry }]);
      launched = true;
      return { exited: Promise.resolve(7) };
    },
    signal: (group, kind) => {
      expect(group).toBe(202);
      signals.push(kind);
    },
    onSignal: (stop) => {
      hooks.stop = stop;
    },
    watch: (check) => {
      hooks.check = check;
      return () => {
        hooks.cancelled = true;
      };
    },
    escalate: (kill) => {
      hooks.kill = kill;
    },
  };
  return { deps, entry, input, messages, signals, receives, hooks, launched: () => launched };
}

test("registers and acknowledges before execution, preserves exit code and cleans the entire group", async () => {
  const f = fixture();
  expect(await processSupervisorMain(f.deps)).toBe(0);
  expect(f.messages).toEqual([{ type: "registered", entry: f.entry }, { type: "started" }, { type: "completed", exitCode: 7 }]);
  expect(f.signals).toEqual(["SIGKILL"]);
  expect(f.hooks.cancelled).toBe(true);
});

test("refuses execution when its own identity or group cannot be established", async () => {
  for (const observation of [
    { status: "unknown" },
    { status: "dead" },
    { status: "alive", identity: { pid: 202, startId: "child", groupId: 999 } },
  ] satisfies ProcessObservation[]) {
    const f = fixture();
    f.deps.probe = () => observation;
    expect(await processSupervisorMain(f.deps)).toBe(1);
    expect(f.launched()).toBe(false);
    expect(f.signals).toEqual([]);
  }
});

test("owner death before acknowledgement prevents execution and escalates exactly once", async () => {
  const f = fixture();
  f.deps.probe = (pid) => (pid === 101 ? { status: "dead" } : { status: "alive", identity: f.entry.process });
  expect(await processSupervisorMain(f.deps)).toBe(0);
  f.hooks.stop();
  f.hooks.stop();
  f.hooks.kill();
  expect(f.launched()).toBe(false);
  expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
});

test("unknown owner identity at acknowledgement, wrong acknowledgements and broken IPC never release execution", async () => {
  for (const mode of ["unknown-owner", "wrong-ack", "disconnected"] as const) {
    const f = fixture();
    if (mode === "unknown-owner")
      f.deps.probe = (pid) => (pid === 101 ? { status: "unknown" } : { status: "alive", identity: f.entry.process });
    if (mode === "wrong-ack") f.receives[1] = { type: "ack", id: "wrong" };
    if (mode === "disconnected") f.deps.send = async () => false;
    expect(await processSupervisorMain(f.deps)).toBe(0);
    expect(f.launched()).toBe(false);
    expect(f.signals).toEqual(["SIGTERM"]);
  }
});

test("watching tolerates unknown probes but stops a reused owner and revalidates escalation", async () => {
  const f = fixture();
  let owner: ProcessObservation = { status: "alive", identity: f.entry.owner };
  let self: ProcessObservation = { status: "alive", identity: f.entry.process };
  f.deps.probe = (pid) => (pid === 101 ? owner : self);
  f.deps.launch = () => {
    owner = { status: "unknown" };
    f.hooks.check();
    expect(f.signals).toEqual([]);
    owner = { status: "alive", identity: { ...f.entry.owner, startId: "reused" } };
    f.hooks.check();
    expect(f.signals).toEqual(["SIGTERM"]);
    self = { status: "alive", identity: { ...f.entry.process, startId: "changed" } };
    expect(() => f.hooks.kill()).toThrow("identity changed");
    self = { status: "alive", identity: f.entry.process };
    return { exited: Promise.resolve(0) };
  };
  expect(await processSupervisorMain(f.deps)).toBe(0);
  expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
});

test("an explicit lifecycle parent is passed to execution and watched independently of the owner", async () => {
  const f = fixture();
  const parent = { pid: 303, startId: "desktop", groupId: 300 };
  f.receives[0] = { ...f.input, parent, logFile: "/private/daemon.log" };
  let observation: ProcessObservation = { status: "alive", identity: parent };
  f.deps.probe = (pid) => {
    if (pid === parent.pid) return observation;
    return { status: "alive", identity: pid === f.entry.owner.pid ? f.entry.owner : f.entry.process };
  };
  f.deps.launch = (command, options) => {
    expect(command).toEqual(f.input.command);
    expect(options).toEqual({ argv0: undefined, output: "pipe", parent, logFile: "/private/daemon.log" });
    observation = { status: "unknown" };
    f.hooks.check();
    expect(f.signals).toEqual([]);
    observation = { status: "alive", identity: { ...parent, startId: "reused" } };
    f.hooks.check();
    expect(f.signals).toEqual(["SIGTERM"]);
    return { exited: Promise.resolve(0) };
  };
  expect(await processSupervisorMain(f.deps)).toBe(0);
  expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
});

test("a proven-dead lifecycle parent prevents release even while the owner remains alive", async () => {
  const f = fixture();
  const parent = { pid: 303, startId: "desktop", groupId: 300 };
  f.receives[0] = { ...f.input, parent };
  f.deps.probe = (pid) => {
    if (pid === parent.pid) return { status: "dead" };
    return { status: "alive", identity: pid === f.entry.owner.pid ? f.entry.owner : f.entry.process };
  };
  expect(await processSupervisorMain(f.deps)).toBe(0);
  expect(f.launched()).toBe(false);
  expect(f.signals).toEqual(["SIGTERM"]);
});

test("a handed-off child is observed by its exit promise without polling either owner, while its lifecycle parent remains watched", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-handoff-watch-"));
  const f = fixture();
  const parent = { pid: 404, startId: "desktop", groupId: 400 };
  const child = { pid: 303, startId: "command", groupId: 202 };
  const ledger = openProcessLedger(root, true);
  f.receives[0] = { ...f.input, root, handoff: true, parent };
  f.deps.register = () => {
    publishProcessRecord(root, f.entry);
    return f.entry;
  };
  const probes: number[] = [];
  f.deps.probe = (pid) => {
    probes.push(pid);
    if (pid === parent.pid) return { status: "alive", identity: parent };
    if (pid === child.pid) return { status: "alive", identity: child };
    return { status: "alive", identity: pid === 101 ? f.entry.owner : f.entry.process };
  };
  f.deps.launch = () => ({ pid: child.pid, exited: Promise.resolve(0) });
  f.deps.send = async (message) => {
    if ("type" in message && message.type === "started") {
      probes.length = 0;
      f.hooks.check();
      expect(probes).toEqual([parent.pid]);
      expect(ledger.read()[0]?.owner).toEqual(child);
      f.deps.probe = (pid) => (pid === parent.pid ? { status: "dead" } : { status: "alive", identity: f.entry.process });
      f.hooks.check();
      expect(f.signals).toEqual(["SIGTERM"]);
    }
    return true;
  };
  try {
    expect(await processSupervisorMain(f.deps)).toBe(0);
    expect(f.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(f.hooks.cancelled).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("cleans descendants even when execution or IPC completion reporting fails", async () => {
  for (const mode of ["launch", "started", "completed", "throw"] as const) {
    const f = fixture();
    f.deps.launch = () => {
      if (mode === "launch") throw new Error("launch failed");
      return { exited: Promise.resolve(0) };
    };
    f.deps.send = async (message) => {
      if ("type" in message && message.type === "started" && mode === "throw") throw new Error("IPC failed");
      if ("type" in message && message.type === mode) return false;
      return true;
    };
    expect(await processSupervisorMain(f.deps)).toBe(mode === "launch" || mode === "throw" ? 1 : 0);
    expect(f.signals).toContain("SIGKILL");
    expect(f.hooks.cancelled).toBe(true);
  }
});

test("the standalone supervisor times out without a registration request", async () => {
  const child = Bun.spawn(processSupervisorArgv(), { detached: true, stdout: "ignore", stderr: "pipe" });
  try {
    expect(await child.exited).toBe(1);
  } finally {
    child.kill("SIGKILL");
    await child.exited;
  }
}, 10000);
