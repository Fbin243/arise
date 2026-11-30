import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeAtomic } from "./fsio.js";
import { journalDir } from "./journal.js";
import type { Plan } from "./worker-types.js";

const Version = z.object({ version: z.string(), buildId: z.string(), schemaIndex: z.number().int() });

const PlanSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9-]{3,64}$/),
  home: z.string().startsWith("/"),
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
  const path = planPath(parsed.home, parsed.id);
  writeAtomic(path, JSON.stringify(parsed));
  return path;
}

export function readPlan(path: string): Plan {
  return PlanSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
