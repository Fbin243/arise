import type { CronRunView, CronView, DoctorReport, ModuleView, QuestView, StepView, WorktreeView } from "./api.js";

export const LANE_LABEL: Record<string, string> = {
  needs_you: "Penalty zone",
  working: "Hunting",
  waiting: "Waiting",
  done: "Quest done",
  terminated: "Terminated",
};

export function formatDoctor(r: DoctorReport): string[] {
  const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" };
  const lines = r.checks.map((c) => `${mark[c.status]}  ${c.label.padEnd(24)} ${c.detail}`);
  return [...lines, "", `overall: ${r.status}`];
}

export function formatStep(s: Pick<StepView, "id" | "status" | "attempts" | "detail" | "retries" | "resumes">): string {
  const extra = [s.retries > 0 ? `retries ${String(s.retries)}` : "", s.resumes > 0 ? `resumes ${String(s.resumes)}` : ""]
    .filter((x) => x !== "")
    .join(" ");
  const detail = s.detail === null || s.detail === "" ? "" : `  ${s.detail.replace(/\s+/g, " ").slice(0, 80)}`;
  return `  ${s.id.padEnd(16)} ${s.status.padEnd(8)} x${String(s.attempts)} ${extra}${detail}`;
}

export function formatWorktree(w: WorktreeView): string {
  const mark = w.current ? "*" : " ";
  const used = w.usedBy === null ? "" : `  (used by ${w.usedBy.slice(0, 8)})`;
  return `${mark} ${w.branch ?? "detached"}  ${w.dir}${used}`;
}

export function formatQuestLine(
  q: Pick<QuestView, "id" | "title" | "status" | "lane" | "costUsd" | "needsHumanReason" | "facts"> & { repoId?: string | null },
): string {
  const pr = typeof q.facts["pr.number"] === "number" ? ` PR#${String(q.facts["pr.number"])}` : "";
  const why = q.needsHumanReason ? ` (${q.needsHumanReason})` : "";
  const bare = q.repoId === null ? " [no repo]" : "";
  return `${q.id.slice(0, 8)}  ${(LANE_LABEL[q.lane] ?? q.lane).padEnd(15)} ${q.status.padEnd(18)} $${q.costUsd.toFixed(2)}${pr}  ${q.title}${bare}${why}`;
}

export function formatIntegration(e: ModuleView): string {
  const state = e.running ? "running" : e.status;
  const issues = e.problems.length > 0 ? `  ${e.problems.join("; ")}` : "";
  const head = `${e.id.padEnd(12)} ${state}${issues}`;
  const pack = e.pack === null ? [] : [`  pack ${e.pack.id} [${e.pack.status}]`];
  const dependents = e.dependents.length === 0 ? [] : [`  used by ${e.dependents.join(", ")}`];
  const conflicts = e.conflicts.map((conflict) => `  conflict: ${conflict}`);
  return [head, ...pack, ...dependents, ...conflicts].join("\n");
}

export function formatCron(j: CronView): string {
  const enabled = j.enabled ? "on" : "off";
  const on = j.temp !== null ? "temp" : enabled;
  const next = j.nextRunAt === null ? "-" : new Date(j.nextRunAt).toISOString();
  const last = j.lastRun === null ? "-" : `${j.lastRun.status}`;
  return `${j.key.padEnd(24)} ${on.padEnd(4)} ${(j.schedule ?? "manual").padEnd(18)} next ${next}  last ${last}  ${j.then.uses}`;
}

export function formatCronRun(r: Pick<CronRunView, "startedAt" | "trigger" | "status" | "detail">): string {
  const when = new Date(r.startedAt).toISOString();
  return `${when}  ${r.trigger.padEnd(9)} ${r.status.padEnd(8)} ${r.detail.replace(/\s+/g, " ").slice(0, 80)}`;
}
