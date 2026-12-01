import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { writeAtomic } from "./fsio.js";
import { journalDir } from "./journal.js";
import type { Plan } from "./worker-types.js";
import { absolutePath, canonicalRoot, checkedPath } from "./path-safety.js";
import { stagingPaths } from "./swap.js";

const Version = z.object({ version: z.string(), buildId: z.string(), schemaIndex: z.number().int() });

const PlanSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9-]{3,64}$/),
  home: z.string().startsWith("/").transform(canonicalRoot),
  dest: z.string().startsWith("/"),
  candidate: z.string().startsWith("/"),
  oldCopy: z.string().startsWith("/"),
  stamp: z.string(),
  target: Version,
  current: Version,
  baseline: z.array(z.string()),
  nonce: z.string().min(6),
  apiBase: z.string().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  handoffMs: z.number().int().positive(),
  stopWaitMs: z.number().int().positive(),
  readinessMs: z.number().int().positive(),
  windowMs: z.number().int().nonnegative(),
});

export function planPath(home: string, id: string): string {
  return join(journalDir(home, id), "plan.json");
}

export function writePlan(plan: Plan): string {
  const parsed = PlanSchema.parse(plan);
  validatePaths(parsed);
  const path = planPath(parsed.home, parsed.id);
  checkedPath(parsed.home, `state/upgrades/${parsed.id}/plan.json`);
  const temp = checkedPath(parsed.home, `state/upgrades/${parsed.id}/plan.json.tmp-${String(process.pid)}`);
  if (existsSync(temp)) throw new Error("plan temporary file already exists");
  writeAtomic(path, JSON.stringify(parsed));
  return path;
}

export function readPlan(path: string): Plan {
  absolutePath(path);
  const parsed = PlanSchema.parse(JSON.parse(readFileSync(checkedPath(dirname(path), basename(path)), "utf8")));
  validatePaths(parsed);
  if (path !== planPath(parsed.home, parsed.id)) throw new Error("plan file is not bound to its operation");
  return parsed;
}

function validatePaths(plan: Plan): void {
  if (canonicalRoot(plan.home) !== plan.home) throw new Error("plan home must be canonical");
  absolutePath(plan.dest);
  checkedPath("/", plan.dest.slice(1));
  if (plan.candidate !== stagingPaths(plan.dest, plan.id).candidate) throw new Error("candidate is not bound to the installation");
  checkedPath("/", plan.candidate.slice(1));
  if (plan.oldCopy !== join(journalDir(plan.home, plan.id), "arise.old")) throw new Error("old copy is not bound to the operation");
  checkedPath(plan.home, `state/upgrades/${plan.id}/arise.old`);
}
