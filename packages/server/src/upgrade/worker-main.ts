import { writeAtomic } from "./fsio.js";
import { journalDir } from "./journal.js";
import { readPlan } from "./plan.js";
import { readProcessEnv } from "../boot/env.js";
import { runWorker } from "./worker.js";
import { realPorts } from "./worker-ports.js";
import { join } from "node:path";
import { acquireTransaction } from "./transaction-lock.js";

export const WORKER_ARG = "__arise-upgrade-worker";

export async function workerMain(args: readonly string[]): Promise<number> {
  if (args[0] === "--desktop-home" && args.length === 3) {
    const { desktopHome } = await import("./desktop-home.js");
    const plan = args[1];
    const action = args[2];
    if (plan === undefined || action === undefined) return 2;
    desktopHome(plan, action);
    return 0;
  }
  const planFile = args[0];
  if (planFile === undefined || args.length !== 1) return 2;
  const plan = readPlan(planFile);
  const release = acquireTransaction(plan);
  try {
    const outcome = await runWorker(plan, realPorts(plan, readProcessEnv()));
    writeAtomic(join(journalDir(plan.home, plan.id), "result.json"), JSON.stringify({ outcome }));
    return outcome === "committed" ? 0 : 1;
  } finally {
    release();
  }
}
