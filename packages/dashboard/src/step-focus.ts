import type { QuestDetail } from "./api";

type QuestStep = QuestDetail["steps"][number];
type QuestEvent = QuestDetail["events"][number];

const WINDOW_SLACK_MS = 1000;

function mentions(step: QuestStep, event: QuestEvent): boolean {
  return event.detail === step.id || event.detail.startsWith(`${step.id}:`) || event.detail.includes(`"stepId":"${step.id}"`);
}

function withinRun(step: QuestStep, event: QuestEvent): boolean {
  if (step.bot === null || step.enteredAt === null || event.kind !== `agent:${step.bot}`) return false;
  const open = step.status === "running" || step.status === "wait" || step.updatedAt === null;
  return event.ts >= step.enteredAt && (open || event.ts <= (step.updatedAt ?? 0) + WINDOW_SLACK_MS);
}

export function stepEvents(step: QuestStep, events: readonly QuestEvent[]): QuestEvent[] {
  return events.filter((event) => mentions(step, event) || withinRun(step, event));
}

export function focusedStep(steps: readonly QuestStep[], id: string | null): QuestStep | null {
  if (id === null) return null;
  return steps.find((step) => step.id === id && step.kind !== null) ?? null;
}

export function logsNote(step: QuestStep): string {
  if (step.bot !== null && step.status === "running") return "Waiting for the agent session…";
  return step.bot === null ? "This step runs no agent, so it has no session log. Its result is in the step panel above." : "This step has no recorded session yet.";
}
