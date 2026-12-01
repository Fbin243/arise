import { type Manifest, serializeManifest } from "./metadata.js";
import { generateSigningKey, signManifest } from "./signing.js";
import type { TrustedKey } from "./trust.js";

export function sampleManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    schema: 1,
    protocol: 1,
    minUpdaterProtocol: 1,
    version: "1.1.0",
    channel: "stable",
    tag: "v1.1.0",
    apiVersion: 1,
    configVersion: 1,
    schemaIndex: 99,
    assets: [
      {
        name: "arise-1.1.0-darwin-arm64.tar.gz",
        platform: "darwin",
        arch: "arm64",
        size: 1024,
        sha256: "a".repeat(64),
        binarySha256: "b".repeat(64),
        buildId: "0123456789abcdef",
        assetsHash: "fedcba9876543210",
      },
    ],
    ...overrides,
  };
}

export interface SignedFixture {
  bytes: Uint8Array;
  signature: string;
  keys: TrustedKey[];
  privateKeyPem: string;
}

export function signedFixture(manifest: Manifest = sampleManifest(), keyId = "test-key"): SignedFixture {
  const key = generateSigningKey(keyId);
  const bytes = serializeManifest(manifest);
  return { bytes, signature: signManifest(bytes, key.privateKeyPem, keyId), keys: [key.trusted], privateKeyPem: key.privateKeyPem };
}

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "@arise/core";
import { Journal, journalDir } from "./journal.js";
import { keepOldCopy, stagingPaths, binaryStamp } from "./swap.js";
import { type Child, type Plan, type Readiness, type WorkerPorts, proofOf } from "./worker-types.js";

export type CandidateMode =
  | "ok"
  | "exits"
  | "wrong-build"
  | "bad-integrity"
  | "new-problems"
  | "wrong-schema"
  | "wrong-proof"
  | "assets-missing"
  | "no-commit"
  | "unhealthy-after-commit";

export class Crash extends Error {}

const READINESS_FAULTS: Record<CandidateMode, Partial<Readiness>> = {
  ok: {},
  exits: {},
  "no-commit": {},
  "unhealthy-after-commit": {},
  "wrong-build": { buildId: "other" },
  "bad-integrity": { integrity: "page 3 corrupt" },
  "new-problems": { problems: ["known problem", "new problem"] },
  "wrong-schema": { schemaIndex: 1 },
  "wrong-proof": { proof: "x" },
  "assets-missing": { assetsOk: false },
};

export interface Sim {
  root: string;
  home: string;
  plan: Plan;
  journal: Journal;
  ports: WorkerPorts;
  state: {
    lock: boolean;
    running: string | null;
    phase: Readiness["phase"];
    spawned: string[];
    commits: number;
    holds: number;
    clock: number;
    pid: number;
  };
  modes: { new: CandidateMode; old: CandidateMode };
  crashAt: string | undefined;
  handoff(drained?: boolean): void;
  fresh(): WorkerPorts;
}

function dbMarker(home: string): string {
  return readFileSync(join(home, "arise.db")).byteLength.toString();
}

export function createSim(overrides: Partial<Plan> = {}): Sim {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-sim-")));
  const home = join(root, "home");
  mkdirSync(join(home, "state"), { recursive: true });
  new Store(join(home, "arise.db")).close();
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  writeFileSync(join(home, "state", "api-token"), "tok\n");
  const bin = join(root, "bin");
  mkdirSync(bin);
  const dest = join(bin, "arise");
  writeFileSync(dest, "OLD", { mode: 0o755 });
  const staging = stagingPaths(dest, "op1");
  mkdirSync(staging.dir);
  writeFileSync(staging.candidate, "NEW", { mode: 0o755 });
  const id = "op1";
  const oldCopy = join(home, "state", "upgrades", id, "arise.old");
  keepOldCopy(dest, oldCopy);
  const plan: Plan = {
    id,
    home,
    dest,
    candidate: staging.candidate,
    oldCopy,
    stamp: binaryStamp(dest),
    target: { version: "1.1.0", buildId: "build-new", schemaIndex: 20 },
    current: { version: "1.0.0", buildId: "build-old", schemaIndex: 19 },
    baseline: ["known problem"],
    nonce: "nonce-1",
    apiBase: "http://127.0.0.1:1",
    handoffMs: 5000,
    stopWaitMs: 2000,
    readinessMs: 3000,
    windowMs: 3000,
    ...overrides,
  };
  const state: Sim["state"] = { lock: true, running: "OLD", phase: "running", spawned: [], commits: 0, holds: 0, clock: 0, pid: 100 };
  const modes: Sim["modes"] = { new: "ok", old: "ok" };
  const journal = new Journal(journalDir(home, id), () => state.clock);
  const report = (): Readiness | undefined => {
    if (state.running === null) return undefined;
    const isNew = state.running === "NEW";
    const mode = isNew ? modes.new : modes.old;
    if (mode === "exits") return undefined;
    const target = isNew ? plan.target : plan.current;
    const bootId = `boot-${state.running}`;
    const base: Readiness = {
      phase: state.phase,
      operation: plan.id,
      proof: proofOf(plan.nonce, bootId),
      bootId,
      productVersion: target.version,
      buildId: target.buildId,
      schemaIndex: target.schemaIndex,
      integrity: "ok",
      problems: ["known problem"],
      assetsOk: true,
    };
    return { ...base, ...READINESS_FAULTS[mode] };
  };
  const stop = (): void => {
    state.running = null;
    state.lock = false;
  };
  const child = (kind: string): Child => ({
    pid: state.pid,
    alive: () => state.running === kind && (kind === "NEW" ? modes.new : modes.old) !== "exits",
    kill: () => stop(),
    stopped: () => state.running === null,
  });
  const build = (): WorkerPorts => ({
    withHome(work) {
      if (state.lock) throw new Error("fixture home has a writer");
      return work();
    },
    now: () => state.clock,
    sleep: (ms) => {
      state.clock += ms;
      return Promise.resolve();
    },
    lockHeld: () => state.lock,
    spawn(binary, operation) {
      const kind = readFileSync(binary, "utf8");
      state.spawned.push(`${kind}:${operation ?? "normal"}`);
      state.running = kind;
      state.lock = true;
      state.phase = operation === null ? "running" : "maintenance";
      state.pid += 1;
      const mode = kind === "NEW" ? modes.new : modes.old;
      if (kind === "NEW" && mode === "exits") {
        writeFileSync(join(home, "arise.db"), "half migrated garbage");
        writeFileSync(join(home, "arise.db-wal"), "candidate wal");
        state.lock = false;
      }
      return child(kind);
    },
    adopt: () => (state.running === null ? undefined : child(state.running)),
    readiness: () => Promise.resolve(report()),
    commit() {
      state.commits += 1;
      const mode = state.running === "NEW" ? modes.new : modes.old;
      if (mode === "no-commit") return Promise.resolve(false);
      state.phase = "running";
      return Promise.resolve(true);
    },
    hold() {
      state.holds += 1;
      state.phase = "maintenance";
      return Promise.resolve();
    },
    checkpoint: (name) => {
      if (sim.crashAt === name) {
        sim.crashAt = undefined;
        throw new Crash(name);
      }
    },
  });
  const sim: Sim = {
    root,
    home,
    plan,
    journal,
    ports: build(),
    state,
    modes,
    crashAt: undefined,
    handoff(drained = true) {
      journal.append("inspected");
      journal.append("staged");
      journal.append("draining");
      if (drained) {
        journal.append("drained");
        stop();
      }
    },
    fresh: build,
  };
  return sim;
}

export function dbSize(sim: Sim): string {
  return dbMarker(sim.home);
}
