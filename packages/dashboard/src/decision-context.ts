import { prOf, type PlanView, type QuestDetail, type QuestStep } from "./api";

type Review =
  | { kind: "questions" | "plan"; plan: PlanView }
  | { kind: "pipeline"; step: string; preview?: string }
  | { kind: "pr"; number: number; url: string; target: string; reason: string }
  | { kind: "unknown"; stage: string; pr: ReturnType<typeof prOf> };

export type Decision = Review & { key: string; heading: string; text: string };

function withinAttempt(step: QuestStep, ts: number): boolean {
  return step.enteredAt !== null && step.updatedAt !== null && ts >= step.enteredAt && ts <= step.updatedAt;
}

function approvalEvent(data: QuestDetail, step: QuestStep) {
  const competing = data.steps.filter((other) => other !== step && other.kind === "approval" && other.attempts > 0);
  const event = data.events.findLast((item) => item.kind === "approval_requested" && withinAttempt(step, item.ts));
  if (event === undefined || competing.some((other) => other.status === "running" || withinAttempt(other, event.ts))) return undefined;
  return event;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function pipelineDecision(data: QuestDetail, step: QuestStep): Decision {
  const event = approvalEvent(data, step);
  return {
    kind: "pipeline",
    key: JSON.stringify(["pipeline", step.id, step.attempts, step.enteredAt, event?.id]),
    heading: "Pipeline approval",
    step: step.id,
    preview: step.approvalPreview,
    text: step.approvalText ?? event?.detail ?? "",
  };
}

function pullRequestDecision(data: QuestDetail, pr: NonNullable<ReturnType<typeof prOf>>, merge: QuestStep): Decision {
  return {
    kind: "pr", ...pr,
    key: JSON.stringify(["pr", pr.url, pr.number, merge.id, merge.attempts, merge.enteredAt, data.facts["pr.headSha"]]),
    heading: "Pull request approval",
    target: textOf(data.facts["pr.repo"]) || data.title,
    reason: textOf(data.needsHumanReason),
    text: textOf(data.facts["pr.summary"]) || textOf(data.facts["pr.body"]) || textOf(data.facts["plan.text"]) || data.prompt,
  };
}

function approvalTarget(data: QuestDetail): Decision | null {
  const pr = prOf(data);
  const plan = data.plan?.state === "approval" ? data.plan : null;
  if (plan === null && pr === null && data.status !== "awaiting_approval") return null;
  const target = data.steps.find((step) => {
    if (step.status !== "halted" && step.status !== "wait") return false;
    if (step.kind === "approval") return true;
    if (step.kind === "code.plan") return plan !== null;
    return step.kind === "github.merge" && typeof data.facts["pr.number"] === "number";
  });
  if (target?.kind === "approval") return pipelineDecision(data, target);
  if (target?.kind === "github.merge" && pr !== null) return pullRequestDecision(data, pr, target);
  if (plan !== null && target?.kind !== "github.merge") {
    return { kind: "plan", plan, key: `plan:${plan.revisionRounds}`, heading: `Plan · revision ${plan.revisionRounds}`, text: plan.text ?? "" };
  }
  return {
    kind: "unknown", stage: data.stage, pr, text: "",
    key: JSON.stringify(["unknown", data.stage, pr?.number, pr?.url]),
    heading: "Quest approval",
  };
}

export function decisionOf(data: QuestDetail): Decision | null {
  const plan = data.plan;
  if (plan?.state === "asking" && data.lane !== "done") {
    return { kind: "questions", plan, key: `questions:${plan.questionRounds}`, heading: `Questions · round ${plan.questionRounds}`, text: "" };
  }
  const awaitingYou = data.lane === "waiting" && (data.status === "awaiting_approval" || data.status === "awaiting_plan");
  if (data.lane !== "needs_you" && !awaitingYou) return null;
  return approvalTarget(data);
}
