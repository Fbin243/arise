import { basename, dirname } from "node:path";
import { inspectGuard, removeStaleGuard } from "../boot/home-guard.js";
import { homeLockPath, verifiedGuardStartId } from "../boot/home-lock.js";
import { canonicalRoot, checkedPath } from "./path-safety.js";
import { fsyncPath } from "./fsio.js";
import { assertStoppedOwner } from "./owner-proof.js";

export function recoverHomeAcquisition(home: string): boolean {
  const raw = `${homeLockPath(home)}.guard`;
  const file = checkedPath(canonicalRoot(dirname(raw)), basename(raw));
  const prior = inspectGuard(file);
  if (prior.kind === "missing") return false;
  if (prior.kind !== "record") throw new Error(`cannot verify ownership of the home acquisition guard ${file}`);
  const removed = removeStaleGuard(file, prior, (owner) => {
    assertStoppedOwner(owner, {
      signal: (pid) => {
        process.kill(pid, 0);
      },
      startId: () => verifiedGuardStartId(owner),
    });
    return true;
  });
  if (!removed) throw new Error("home acquisition guard changed");
  fsyncPath(dirname(file));
  return true;
}
