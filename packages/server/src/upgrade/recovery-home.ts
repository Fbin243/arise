import { existsSync, lstatSync, readFileSync, unlinkSync } from "node:fs";
import { basename, dirname } from "node:path";
import { z } from "zod";
import { homeLockPath } from "../boot/home-lock.js";
import { canonicalRoot, checkedPath } from "./path-safety.js";
import { fsyncPath } from "./fsio.js";
import { assertStoppedOwner } from "./owner-proof.js";

const Holder = z.strictObject({ pid: z.number().int().positive(), startId: z.string().min(1) });

export function recoverHomeAcquisition(home: string): boolean {
  const raw = `${homeLockPath(home)}.guard`;
  const file = checkedPath(canonicalRoot(dirname(raw)), basename(raw));
  if (!existsSync(file)) return false;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 4096) throw new Error("home acquisition guard is not a bounded regular file");
  const text = readFileSync(file, "utf8");
  const owner = Holder.parse(JSON.parse(text));
  assertStoppedOwner(owner);
  const current = lstatSync(file);
  if (current.dev !== stat.dev || current.ino !== stat.ino || readFileSync(file, "utf8") !== text)
    throw new Error("home acquisition guard changed");
  unlinkSync(file);
  fsyncPath(dirname(file));
  return true;
}
