import { randomUUID } from "node:crypto";
import type { StepResult } from "../fsm/types.js";
import { questBindings } from "../telemetry/bindings.js";
import type { EngineDeps } from "./deps.js";

interface StepIdentity {
  questId: string;
  stepId: string;
  uses: string;
}

function outcomeOf(result: StepResult): { outcome: string; problem: string | undefined } {
  if (result.kind === "error") return { outcome: `error:${result.error.kind}`, problem: result.error.message };
  return { outcome: result.kind, problem: undefined };
}

export function observeStep(d: EngineDeps, step: StepIdentity, run: () => Promise<StepResult>): Promise<StepResult> {
  const attempt = d.store.steps.attempts(step.questId, step.stepId);
  const runId = randomUUID();
  return d.telemetry.scoped(
    "step.run",
    {
      bindings: { ...questBindings(d.store, step.questId), step_id: step.stepId, attempt, run_id: runId },
      attributes: {
        "quest.id": step.questId,
        "step.id": step.stepId,
        "step.uses": step.uses,
        "step.attempt": attempt,
        "step.run_id": runId,
      },
    },
    async (span) => {
      const started = Date.now();
      d.telemetry.log.info({ uses: step.uses }, "step started");
      const result = await run();
      const { outcome, problem } = outcomeOf(result);
      span.set("step.outcome", outcome);
      const fields = { uses: step.uses, outcome, ms: Date.now() - started };
      if (problem === undefined) {
        d.telemetry.log.info(fields, "step finished");
        return result;
      }
      span.fail(problem);
      d.telemetry.log.warn({ ...fields, error: problem }, "step failed");
      return result;
    },
  );
}
