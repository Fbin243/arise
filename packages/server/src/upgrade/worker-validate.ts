import { type Failure, type Plan, type Readiness, type WorkerPorts, failure, proofOf } from "./worker-types.js";

const POLL_MS = 250;

export function judgeReadiness(
  plan: Plan,
  expect: { version: string; buildId: string; schemaIndex: number },
  r: Readiness,
): Failure | undefined {
  if (r.operation !== plan.id || r.proof !== proofOf(plan.nonce, r.bootId))
    return failure("wrong-process", "the answering process is not the one this operation started");
  if (r.productVersion !== expect.version || r.buildId !== expect.buildId) {
    return failure("wrong-build", `expected ${expect.version} (${expect.buildId}) but ${r.productVersion} (${r.buildId}) answered`);
  }
  if (r.schemaIndex !== expect.schemaIndex)
    return failure("wrong-schema", `database schema is ${String(r.schemaIndex)}, expected ${String(expect.schemaIndex)}`);
  if (r.integrity !== "ok") return failure("integrity", `database integrity check reported ${r.integrity}`);
  const fresh = r.problems.filter((problem) => !plan.baseline.includes(problem));
  if (fresh.length > 0)
    return failure("new-problems", `the new version reports problems the old one did not: ${fresh.slice(0, 3).join("; ")}`);
  if (!r.assetsOk) return failure("assets", "the dashboard assets are not served");
  return undefined;
}

export async function awaitReady(
  plan: Plan,
  ports: WorkerPorts,
  alive: () => boolean,
  expect: { version: string; buildId: string; schemaIndex: number },
): Promise<Failure | undefined> {
  const deadline = ports.now() + plan.readinessMs;
  while (ports.now() < deadline) {
    const r = await ports.readiness();
    if (r !== undefined) {
      const judged = judgeReadiness(plan, expect, r);
      if (judged !== undefined) return judged;
      if (r.phase === "maintenance") return undefined;
    } else if (!alive()) {
      return failure("exited", "the process exited before it became ready");
    }
    await ports.sleep(POLL_MS);
  }
  return failure("readiness-timeout", `no ready answer within ${String(plan.readinessMs)} ms`);
}
