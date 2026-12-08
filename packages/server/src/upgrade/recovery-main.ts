import { join } from "node:path";
import { type Vars, readProcessEnv } from "../boot/env.js";
import { writeAtomic } from "./fsio.js";
import { Journal, journalDir } from "./journal.js";
import { canonicalRoot, validatedId } from "./path-safety.js";
import { planPath, readPlan } from "./plan.js";
import { assertRecoverable, recoverUpgrade } from "./recovery.js";
import { realPorts, workerToken } from "./worker-ports.js";

export async function recoveryMain(args: readonly string[], vars: Vars = readProcessEnv()): Promise<number> {
  const [id] = args;
  const configured = vars["ARISE_HOME"];
  if (args.length !== 1 || id === undefined || configured === undefined)
    throw new Error("offline recovery requires one operation id and explicit ARISE_HOME");
  const home = canonicalRoot(configured);
  const plan = readPlan(planPath(home, validatedId(id)));
  assertRecoverable(new Journal(journalDir(home, id)).projection());
  const token = await workerToken(plan, vars);
  const outcome = await recoverUpgrade(plan, realPorts(plan, { ...vars, ARISE_API_TOKEN: token }));
  writeAtomic(join(journalDir(home, id), "result.json"), JSON.stringify({ outcome, recovery: true }));
  return outcome === "rolled-back" ? 0 : 1;
}
