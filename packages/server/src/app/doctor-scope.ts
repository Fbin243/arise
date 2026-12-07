import { z } from "zod";
import { DoctorReportSchema, reportDigest } from "./doctor-report.js";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";

const ApprovalSchema = z.object({ digest: z.string(), solution: z.string() });

export interface DoctorScope {
  parent: string;
  child: string;
  step: string;
}

export function requireDoctorScope(engine: QuestService, scope: DoctorScope) {
  const child = engine.store.quests.must(scope.child);
  if (
    child.completed ||
    child.terminated ||
    !engine.store.links.parents(scope.child, "doctor").includes(scope.parent) ||
    !["diagnose", "fix", "verify"].includes(scope.step) ||
    engine.store.stepState.state(child.id, scope.step) !== "running"
  ) {
    throw new HttpError(403, "doctor scope is not active");
  }
  return engine.store.quests.must(scope.parent);
}

function approvedActions(engine: QuestService, scope: DoctorScope) {
  requireDoctorScope(engine, scope);
  if (scope.step !== "fix") throw new HttpError(403, "doctor writes are only allowed during fix");
  const parsed = DoctorReportSchema.safeParse(engine.store.outputs.all(scope.child)["diagnose"]);
  if (!parsed.success) throw new HttpError(403, "solution has not been approved");
  const report = parsed.data;
  const approval = ApprovalSchema.safeParse(engine.store.facts.all(scope.child)["doctor.approved"]);
  if (!approval.success || approval.data.digest !== reportDigest(report)) throw new HttpError(403, "solution has not been approved");
  const solution = report.solutions.find((s) => s.id === approval.data.solution);
  if (!solution) throw new HttpError(403, "approved solution is missing");
  return { solution, digest: approval.data.digest };
}

export function applyDoctor(engine: QuestService, scope: DoctorScope) {
  const { solution, digest } = approvedActions(engine, scope);
  const rt = engine.config.runtimeOf(scope.parent);
  const definition = rt.pipeline.definition(scope.parent);
  const pending = [...solution.actions.entries()].filter(
    ([index]) => !engine.store.events.byKey("arise.doctor.action", `doctor:${scope.child}:${digest}:${solution.id}:${index}`),
  );
  for (const [, action] of pending) {
    if (action.kind === "retry") {
      const step = definition.steps.find((s) => s.id === action.step);
      const state = engine.store.stepState.state(scope.parent, action.step);
      if (!step || step.uses === "approval" || !["failed", "needs_human"].includes(state))
        throw new HttpError(403, "only failed non-gate steps may be retried");
    }
    if (
      action.kind === "resume" &&
      definition.steps.some((s) => s.uses === "approval" && engine.store.stepState.state(scope.parent, s.id) === "waiting")
    ) {
      throw new HttpError(403, "doctor cannot resume through a parent approval gate");
    }
  }
  const results: string[] = [];
  for (const [index, action] of pending) {
    const key = `doctor:${scope.child}:${digest}:${solution.id}:${index}`;
    if (engine.store.events.byKey("arise.doctor.action", key)) continue;
    engine.store.withTx(() => {
      engine.bus.emit("arise.doctor.action", { quest: scope.parent, child: scope.child, action }, { key, source: "quest-doctor" });
      engine.life.event(scope.parent, "doctor.action", JSON.stringify({ child: scope.child, action }));
      switch (action.kind) {
        case "retry":
          engine.commands.controls(scope.parent).retryStep(scope.parent, action.step);
          break;
        case "unpause":
          engine.commands.controls(scope.parent).unpause(scope.parent);
          break;
        case "resume":
          engine.commands.resume(scope.parent, action.text);
          break;
      }
    });
    results.push(action.kind);
  }
  return { applied: results };
}
