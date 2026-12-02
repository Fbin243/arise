import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { acquireHomeLock } from "../boot/home-lock.js";
import { createSnapshot, restoreSnapshot, snapshotDir, verifySnapshot } from "./backup.js";

const PlanSchema = z.object({
  nonce: z.string().regex(/^[a-f0-9]{64}$/),
  operation: z.string(),
  home: z.string(),
  work: z.string(),
});

export function desktopHome(planFile: string, action: string, restore = restoreSnapshot): void {
  const stat = lstatSync(planFile);
  if (!stat.isFile() || stat.size > 65536 || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.())
    throw new Error("desktop home plan must be private and owned");
  const plan = PlanSchema.parse(JSON.parse(readFileSync(planFile, "utf8")));
  if (
    plan.operation !== `desktop-${plan.nonce}` ||
    planFile !== join(plan.work, "plan.json") ||
    realpathSync(plan.work) !== plan.work ||
    realpathSync(plan.home) !== plan.home
  )
    throw new Error("desktop home plan paths do not match");
  if (action !== "backup" && action !== "restore" && action !== "check") throw new Error("invalid desktop home action");
  const lease = acquireHomeLock(plan.home, process.pid);
  if (!lease.ok) throw new Error("offline desktop mutation requires exclusive home ownership");
  try {
    const dir = snapshotDir(plan.home, plan.nonce);
    if (action === "backup" && !existsSync(dir)) createSnapshot(plan.home, plan.nonce);
    if (action !== "check" && verifySnapshot(dir).length !== 0) throw new Error("desktop snapshot does not verify");
    if (action === "restore") restore(plan.home, dir, join(dir, "failed"));
  } finally {
    lease.release();
  }
}
