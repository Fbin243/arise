import { DoctorConfigSchema } from "@arise/builtins";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";
import { DoctorReportSchema, reportDigest } from "./doctor-report.js";
import { questHealth } from "./quest-health.js";

const submissions = new WeakMap<QuestService, Promise<void>>();
const decisions = new WeakMap<QuestService, Set<string>>();

export function doctorReport(engine: QuestService, parent: string) {
  const children = engine.store.links.children(parent, "doctor");
  return children
    .slice(-10)
    .reverse()
    .map((id) => {
      const q = engine.store.quests.must(id);
      const parsed = DoctorReportSchema.safeParse(engine.store.outputs.all(id)["diagnose"]);
      return { id, status: engine.queries.view(q).status, report: parsed.success ? parsed.data : null };
    });
}

function checkPipeline(engine: QuestService, parent: string, cap: number) {
  const rt = engine.config.runtimeOf(parent);
  const pipeline = rt.pipeline.registries.pipelines.get("quest-doctor")?.value;
  if (!pipeline || (pipeline.limits?.maxCostPerQuestUsd ?? Infinity) > cap || (pipeline.limits?.maxMinutes ?? Infinity) > 10) {
    throw new HttpError(422, "doctor requires an enabled bounded quest-doctor pipeline");
  }
  if (
    pipeline.guardrails.length > 0 ||
    pipeline.onCancel.length > 0 ||
    pipeline.steps.length !== 4 ||
    pipeline.steps.some((s, index) => s.id !== ["diagnose", "approval", "fix", "verify"][index]) ||
    pipeline.steps.some(
      (s) => s.uses !== (s.id === "approval" ? "approval" : "agent") || (s.id !== "approval" && s.with["agent"] !== "quest-doctor"),
    )
  ) {
    throw new HttpError(422, "doctor pipeline may only use the four scoped doctor steps");
  }
  const agent = rt.pipeline.registries.agents.get("quest-doctor")?.value;
  if (!agent?.enabled || agent.runtime !== "opencode" || agent.permissions.workspace !== "read" || agent.guardrails.length > 0) {
    throw new HttpError(422, "doctor requires the scoped read-only OpenCode runtime");
  }
  return pipeline.limits?.maxCostPerQuestUsd ?? cap;
}

async function submit(engine: QuestService, id: string) {
  const parent = engine.store.quests.get(id);
  if (!parent) throw new HttpError(404, "quest not found");
  if (parent.completed || engine.store.links.parents(id, "doctor").length > 0) throw new HttpError(409, "parent cannot be diagnosed");
  const rt = engine.config.runtimeOf(id);
  const settings = DoctorConfigSchema.parse(rt.config.modules["doctor"] ?? {});
  if (!settings.enabled) throw new HttpError(422, "doctor is disabled");
  const prior = doctorReport(engine, id);
  const active = prior.find((p) => !["done", "failed", "terminated"].includes(p.status));
  if (active) return { id: active.id };
  const health = questHealth(engine.store, parent);
  if (!parent.needs_human && !parent.terminated && !health && !["waiting", "needs_you"].includes(engine.queries.view(parent).lane)) {
    throw new HttpError(409, "parent must be waiting, blocked, failed or stuck");
  }
  const key = health?.stuck[0]?.key || `manual:${parent.updated_at}`;
  const previous = prior.find((p) => engine.store.facts.all(p.id)["doctor.reason"] === key);
  if (previous) return { id: previous.id };
  const reserve = checkPipeline(engine, id, settings.maxCostUsd);
  const daily = engine.store.quests
    .all()
    .filter((q) => q.created_at >= Date.now() - 86_400_000 && engine.store.links.parents(q.id, "doctor").length > 0)
    .reduce(
      (sum, q) => sum + Math.max(engine.store.costs.ofQuest(q.id), Number(engine.store.facts.all(q.id)["doctor.reserve"]) || reserve),
      0,
    );
  if (daily + reserve > settings.dailyCostUsd) throw new HttpError(409, "doctor daily budget exhausted");
  const running = engine.store.quests.all().filter((q) => engine.queries.view(q).status === "working").length;
  if (running >= rt.config.limits.maxConcurrent) throw new HttpError(409, "no spare quest slot for doctor");
  const outcome = await engine.requests.submit({
    text: `Diagnose parent quest ${id}. Use only scoped arise tools. Never approve its gates or invent authority.`,
    pipeline: "quest-doctor",
    source: "quest-doctor",
    repo: parent.repo_id ?? undefined,
    parent: id,
    link: "doctor",
    key: `doctor:${id}:${key}`,
    facts: { "doctor.parent": id, "doctor.reason": key, "doctor.reserve": reserve, "doctor.feedback": "" },
  });
  if (!outcome.ok) throw new HttpError(422, outcome.error);
  engine.life.event(id, "doctor.started", outcome.id);
  return { id: outcome.id };
}

export async function startQuestDoctor(engine: QuestService, id: string) {
  const previous = submissions.get(engine) ?? Promise.resolve();
  let release: (() => void) | undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  submissions.set(engine, current);
  await previous;
  try {
    return await submit(engine, id);
  } finally {
    release?.();
    if (submissions.get(engine) === current) submissions.delete(engine);
  }
}

async function decide(
  engine: QuestService,
  parent: string,
  input: { child: string; solution?: string | undefined; feedback?: string | undefined },
) {
  if (!engine.store.links.children(parent, "doctor").includes(input.child)) throw new HttpError(404, "doctor not found");
  const child = engine.store.quests.must(input.child);
  if (engine.store.stepState.state(child.id, "approval") !== "waiting") throw new HttpError(409, "doctor is not awaiting a solution");
  if (input.solution !== undefined) {
    const report = DoctorReportSchema.parse(engine.store.outputs.all(child.id)["diagnose"]);
    if (report.solutions.filter((s) => s.id === input.solution).length !== 1) throw new HttpError(422, "unknown or duplicate solution");
    engine.store.facts.set(child.id, "doctor.approved", { digest: reportDigest(report), solution: input.solution });
    engine.life.event(parent, "doctor.approved", JSON.stringify({ child: child.id, solution: input.solution }));
    await engine.commands.decide(child.id, "approve");
    return;
  }
  engine.store.facts.set(child.id, "doctor.approved", null);
  engine.store.facts.set(child.id, "doctor.feedback", input.feedback ?? "Rejected. Reconsider the diagnosis.");
  engine.life.event(parent, "doctor.feedback", input.feedback ?? "Rejected");
  await engine.commands.decide(child.id, "reject", input.feedback);
}

export async function decideDoctor(
  engine: QuestService,
  parent: string,
  input: { child: string; solution?: string | undefined; feedback?: string | undefined },
) {
  const active = decisions.get(engine) ?? new Set<string>();
  if (active.has(input.child)) throw new HttpError(409, "doctor decision is already in progress");
  decisions.set(engine, active);
  active.add(input.child);
  try {
    await decide(engine, parent, input);
  } finally {
    active.delete(input.child);
  }
}
