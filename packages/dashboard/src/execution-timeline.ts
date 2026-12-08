import type { QuestStep, TimelineTransition } from "./api";
import type { TranscriptTurn } from "./transcript";

export interface Execution {
  id: string;
  stepId: string;
  agent: string | null;
  isAgent: boolean;
  started: number;
  ended: number | null;
  state: TimelineTransition["to"];
  attempt: number;
}

export interface ExecutionRow {
  id: string;
  started: number;
  execution?: Execution;
  turn?: TranscriptTurn;
}

const settled = new Set<TimelineTransition["to"]>(["succeeded", "failed", "cancelled", "skipped"]);

function closeExecution(execution: Execution | undefined, at: number) {
  if (execution && execution.ended === null) execution.ended = at;
}

function beginExecution(transition: TimelineTransition, step: Pick<QuestStep, "kind" | "bot"> | undefined, attempt: number): Execution {
  return {
    id: `execution:${transition.id}`,
    stepId: transition.stepId,
    agent: step?.kind === "agent" ? step.bot : null,
    isAgent: step?.kind === "agent",
    started: transition.at,
    ended: settled.has(transition.to) ? transition.at : null,
    state: transition.to,
    attempt,
  };
}

export function executions(transitions: readonly TimelineTransition[], steps: readonly Pick<QuestStep, "id" | "kind" | "bot">[]): Execution[] {
  const definitions = new Map(steps.map((step) => [step.id, step]));
  const current = new Map<string, Execution>();
  const attempts = new Map<string, number>();
  const result: Execution[] = [];
  for (const transition of [...transitions].sort((a, b) => a.at - b.at || a.id - b.id)) {
    const previous = current.get(transition.stepId);
    if (transition.to === "pending" || transition.to === "ready") {
      closeExecution(previous, transition.at);
      current.delete(transition.stepId);
      continue;
    }
    if (!previous || transition.to === "running" || previous.ended !== null) {
      closeExecution(previous, transition.at);
      const attempt = (attempts.get(transition.stepId) ?? 0) + 1;
      attempts.set(transition.stepId, attempt);
      const execution = beginExecution(transition, definitions.get(transition.stepId), attempt);
      current.set(transition.stepId, execution);
      result.push(execution);
    } else {
      previous.state = transition.to;
      if (settled.has(transition.to)) previous.ended = transition.at;
    }
  }
  return result;
}

export function executionRows(runs: readonly Execution[], turns: readonly TranscriptTurn[]): ExecutionRow[] {
  const matched = new Set<string>();
  const rows: ExecutionRow[] = turns.map((turn) => {
    const candidates = runs.filter((run) =>
      run.agent !== null && run.agent === turn.session.agent && turn.started >= run.started
      && (run.ended === null || turn.started < run.ended));
    const execution = candidates.length === 1 ? candidates[0] : undefined;
    if (execution) matched.add(execution.id);
    return { id: turn.id, started: turn.started, turn, ...(execution ? { execution } : {}) };
  });
  for (const execution of runs) {
    if (!matched.has(execution.id)) rows.push({ id: execution.id, started: execution.started, execution });
  }
  return rows.sort((a, b) => a.started - b.started || a.id.localeCompare(b.id));
}
