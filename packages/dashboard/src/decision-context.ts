import { prOf, type PlanView, type QuestDetail, type QuestStep } from "./api";

type Review =
  | { kind: "questions" | "plan"; plan: PlanView }
  | { kind: "pipeline"; step: string }
  | { kind: "pr"; number: number; url: string; target: string; reason: string };

export type Decision = Review & { key: string; heading: string; text: string };

function withinAttempt(step: QuestStep, ts: number): boolean {
  return step.enteredAt !== null && step.updatedAt !== null && ts >= step.enteredAt && ts <= step.updatedAt;
}

function approvalEvent(data: QuestDetail, step: QuestStep | undefined) {
  if (step === undefined) return undefined;
  const competing = data.steps.filter((other) => other !== step && other.kind === "approval" && other.attempts > 0);
  const event = data.events.findLast((item) => item.kind === "approval_requested" && withinAttempt(step, item.ts));
  if (event === undefined || competing.some((other) => other.status === "running" || withinAttempt(other, event.ts))) return undefined;
  return event;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function pipelineDecision(data: QuestDetail, step: QuestStep | undefined): Decision {
  const event = approvalEvent(data, step);
  return {
    kind: "pipeline",
    key: JSON.stringify(["pipeline", step?.id, step?.attempts, step?.enteredAt, event?.id]),
    heading: "Pipeline approval",
    step: step?.id ?? data.stage,
    text: event?.detail ?? "",
  };
}

function pullRequestDecision(data: QuestDetail, pr: NonNullable<ReturnType<typeof prOf>>, merge: QuestStep | undefined): Decision {
  return {
    kind: "pr", ...pr,
    key: JSON.stringify(["pr", pr.url, pr.number, merge?.id, merge?.attempts, merge?.enteredAt, data.facts["pr.headSha"]]),
    heading: "Pull request approval",
    target: textOf(data.facts["pr.repo"]) || data.title,
    reason: textOf(data.needsHumanReason),
    text: textOf(data.facts["pr.summary"]) || textOf(data.facts["pr.body"]) || textOf(data.facts["plan.text"]) || data.prompt,
  };
}

function approvalTarget(data: QuestDetail): Decision | null {
  const pr = prOf(data);
  const waiting = data.status === "awaiting_approval";
  const target = data.steps.find((step) => {
    if (step.kind === "approval") return waiting && step.status === "wait";
    return pr !== null && step.kind === "github.merge" && (step.status === "halted" || step.status === "wait");
  });
  if (pr !== null && (target?.kind === "github.merge" || !waiting)) return pullRequestDecision(data, pr, target);
  return waiting ? pipelineDecision(data, target) : null;
}

export function decisionOf(data: QuestDetail): Decision | null {
  const plan = data.plan;
  if (plan?.state === "asking" && data.lane !== "cleared") {
    return { kind: "questions", plan, key: `questions:${plan.questionRounds}`, heading: `Questions · round ${plan.questionRounds}`, text: "" };
  }
  if (data.lane !== "needs_you") return null;
  if (plan?.state === "approval") {
    return { kind: "plan", plan, key: `plan:${plan.revisionRounds}`, heading: `Plan · revision ${plan.revisionRounds}`, text: plan.text ?? "" };
  }
  return approvalTarget(data);
}
