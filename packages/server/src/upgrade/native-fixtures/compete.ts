import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPlan, planPath } from "../plan.js";
import { recoverUpgrade } from "../recovery.js";
import type { Plan, WorkerPorts } from "../worker-types.js";

export async function competeRecovery(plan: Plan, ports: WorkerPorts, control: string, mode: string): Promise<never> {
  const id = mode.slice("offline-recovery-race-".length);
  writeFileSync(join(control, `recover-ready-${id}`), "ready");
  while (!existsSync(join(control, "recover-go")) && !existsSync(join(control, `recover-go-${id}`))) await Bun.sleep(10);
  try {
    Object.assign(plan, readPlan(planPath(plan.home, plan.id)));
    const outcome = await recoverUpgrade(plan, {
      ...ports,
      async readiness() {
        writeFileSync(join(control, "recover-held"), id);
        while (!existsSync(join(control, "recover-continue"))) await Bun.sleep(10);
        return await ports.readiness();
      },
    });
    writeFileSync(join(control, `recover-outcome-${id}`), outcome);
    process.exit(0);
  } catch (error) {
    writeFileSync(join(control, `recover-refused-${id}`), error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
