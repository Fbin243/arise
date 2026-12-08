import { createHash } from "node:crypto";

export interface Plan {
  id: string;
  home: string;
  dest: string;
  candidate: string;
  oldCopy: string;
  stamp: string;
  target: { version: string; buildId: string; schemaIndex: number };
  current: { version: string; buildId: string; schemaIndex: number };
  baseline: string[];
  nonce: string;
  apiBase: string;
  handoffMs: number;
  stopWaitMs: number;
  readinessMs: number;
  windowMs: number;
}

export interface Readiness {
  phase: "running" | "draining" | "maintenance";
  operation: string | null;
  proof: string | null;
  bootId: string;
  productVersion: string;
  buildId: string;
  schemaIndex: number;
  integrity: string;
  problems: string[];
  assetsOk: boolean;
}

export interface Child {
  pid: number;
  startId?: string;
  stopped?(): boolean;
  alive(): boolean;
  kill(signal: "SIGTERM" | "SIGKILL"): void;
}

export interface WorkerPorts {
  withHome<T>(work: () => T): T;
  now(): number;
  sleep(ms: number): Promise<void>;
  lockHeld(): boolean;
  spawn(binary: string, operation: string | null): Child | Promise<Child>;
  adopt(pid: number, startId?: string): Child | undefined;
  readiness(): Promise<Readiness | undefined>;
  commit(): Promise<boolean>;
  hold(): Promise<void>;
  checkpoint?: (name: string) => void;
}

export interface WorkerFs {
  snapshot(plan: Plan): string;
  restore(plan: Plan): string;
  swap(plan: Plan): void;
  restoreBinary(plan: Plan): void;
  prune(plan: Plan): void;
}

export function proofOf(nonce: string, bootId: string): string {
  return createHash("sha256").update(`arise-upgrade-proof:${nonce}:${bootId}`).digest("hex");
}

export interface Failure {
  code: string;
  message: string;
}

export function failure(code: string, message: string): Failure {
  return { code, message };
}
