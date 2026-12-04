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

async function revisionAt(d: EngineDeps, questId: string): Promise<string | null> {
  const dir = d.store.quests.get(questId)?.workdir;
  if (!dir) return null;
  try {
    return await d.ports.repo.headSha(dir);
  } catch (error) {
    d.telemetry.log.warn({ error: String(error), quest_id: questId }, "workspace revision unavailable");
    return null;
  }
}

async function observedRun(d: EngineDeps, step: StepIdentity, run: () => Promise<StepResult>, runId: string): Promise<StepResult> {
  const before = await revisionAt(d, step.questId);
  try {
    return await run();
  } finally {
    const after = await revisionAt(d, step.questId);
    d.life.event(step.questId, "workspace.range", JSON.stringify({ stepId: step.stepId, runId, before, after }));
  }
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
      const result = await observedRun(d, step, run, runId);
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
