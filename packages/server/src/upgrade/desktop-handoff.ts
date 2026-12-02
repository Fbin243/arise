import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { MaintenanceGate } from "../app/maintenance.js";
import type { Identity } from "./identity.js";
import { writeAtomic } from "./fsio.js";
import type { BootUpgrade } from "./readiness.js";
import { proofOf, type Readiness } from "./worker-types.js";

const version = z.object({ version: z.string().min(1), buildId: z.string().min(1) });
const schema = z.looseObject({
  operation: z.string().regex(/^desktop-[A-Za-z0-9-]+$/),
  nonce: z.string().min(32).max(128),
  phase: z.enum([
    "prepared",
    "drained",
    "stopping",
    "stopped",
    "backed-up",
    "swapping",
    "swapped",
    "checking",
    "committing",
    "committed",
    "restoring",
    "rollback-committing",
    "rolled-back",
    "cancelled",
    "recovery-required",
  ]),
  current: version,
  target: version,
});

export function desktopHandoff(home: string) {
  const path = join(home, "state", "desktop-upgrade.json");
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65_536 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw new Error("desktop handoff must be a private, user-owned regular file");
    return schema.parse(JSON.parse(readFileSync(fd, "utf8")));
  } finally {
    closeSync(fd);
  }
}

export function desktopBoot(home: string) {
  const handoff = desktopHandoff(home);
  if (handoff === undefined || ["committed", "rolled-back", "cancelled"].includes(handoff.phase)) return;
  return { operation: handoff.operation, nonce: handoff.nonce };
}

export function desktopCanCommit(home: string, boot: BootUpgrade, readiness: Readiness): boolean {
  const handoff = desktopHandoff(home);
  if (
    handoff === undefined ||
    handoff.operation !== boot.operation ||
    handoff.nonce !== boot.nonce ||
    !["committing", "restoring", "rollback-committing"].includes(handoff.phase)
  )
    return false;
  const expected = handoff.phase === "committing" ? handoff.target : handoff.current;
  return (
    readiness.phase === "maintenance" &&
    readiness.operation === boot.operation &&
    readiness.proof === proofOf(boot.nonce, readiness.bootId) &&
    readiness.integrity === "ok" &&
    readiness.assetsOk &&
    readiness.problems.length === 0 &&
    readiness.productVersion === expected.version &&
    readiness.buildId === expected.buildId
  );
}

export async function cancelDesktop(d: { home: string; gate: MaintenanceGate }, nonce: string, sealed = false): Promise<boolean> {
  const handoff = desktopHandoff(d.home);
  if (
    handoff === undefined ||
    handoff.nonce !== nonce ||
    !(sealed ? ["prepared", "drained", "stopping"] : ["prepared", "drained"]).includes(handoff.phase) ||
    (d.gate.operation !== null && d.gate.operation !== handoff.operation)
  )
    return false;
  writeAtomic(join(d.home, "state", "desktop-upgrade.json"), JSON.stringify({ ...handoff, phase: "cancelled" }), 0o600);
  if (d.gate.operation === handoff.operation) await d.gate.releaseAsync(handoff.operation);
  return true;
}

export function sealDesktop(d: { home: string; gate: MaintenanceGate }, nonce: string): boolean {
  const handoff = desktopHandoff(d.home);
  if (handoff?.nonce !== nonce || handoff.phase !== "drained" || d.gate.operation !== handoff.operation) return false;
  writeAtomic(join(d.home, "state", "desktop-upgrade.json"), JSON.stringify({ ...handoff, phase: "stopping" }), 0o600);
  return true;
}

export async function prepareDesktop(d: { home: string; gate: MaintenanceGate; identity: Identity }, nonce: string) {
  const handoff = desktopHandoff(d.home);
  if (
    d.identity.installation.kind !== "desktop-sidecar" ||
    d.identity.installation.applyMechanism !== "desktop" ||
    !d.identity.installation.canApply ||
    handoff === undefined ||
    handoff.nonce !== nonce ||
    handoff.phase !== "prepared" ||
    handoff.current.version !== d.identity.productVersion ||
    handoff.current.buildId !== d.identity.buildId
  )
    return false;
  if (!d.gate.begin(handoff.operation)) return false;
  try {
    const result = await d.gate.drain(handoff.operation, 300_000);
    if (!result.drained) {
      await cancelDesktop(d, nonce);
      return false;
    }
    const current = desktopHandoff(d.home);
    if (current?.operation !== handoff.operation || current.nonce !== nonce || current.phase !== "prepared") {
      await d.gate.releaseAsync(handoff.operation);
      return false;
    }
    writeAtomic(join(d.home, "state", "desktop-upgrade.json"), JSON.stringify({ ...handoff, phase: "drained" }), 0o600);
    return true;
  } catch (error) {
    await cancelDesktop(d, nonce);
    throw error;
  }
}
