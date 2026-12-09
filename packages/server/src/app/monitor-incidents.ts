import type { QuestRow, Store } from "@arise/core";
import type { Incident } from "./chat-monitor.js";
import type { DoctorReport } from "./doctor.js";
import type { HealthIncident } from "./quest-health.js";

const QUEST_CHECKS = new Set(["stuck", "waiting", "runtime"]);
const FAILED_STEPS = new Set(["fail", "timeout", "halted"]);

export function healthIncident({ quest, finding }: HealthIncident): Incident {
  const evidence = finding.evidence.length === 0 ? "" : `\nEvidence:\n${finding.evidence.map((e) => `- ${e}`).join("\n")}`;
  return {
    kind: finding.reason === "gate" ? "waiting" : "stuck",
    key: `monitor:${quest.id}:${finding.key}`,
    questId: quest.id,
    title: quest.title,
    detail: `${finding.detail}${finding.step === null ? "" : ` (step ${finding.step})`}${evidence}`,
  };
}

export function checkIncidents(report: DoctorReport, previous: DoctorReport | undefined): Incident[] {
  const failing = (r: DoctorReport | undefined, id: string) => r?.checks.find((c) => c.id === id)?.status;
  const out: Incident[] = [];
  const bad = report.checks.filter((c) => c.status === "fail" && !QUEST_CHECKS.has(c.id));
  if (bad.length > 0 && bad.some((c) => failing(previous, c.id) !== "fail")) {
    out.push({
      kind: "checks",
      key: `monitor:checks:${String(report.at)}`,
      questId: null,
      title: bad.map((c) => c.label).join(", "),
      detail: bad.map((c) => `${c.label}: ${c.detail}`).join("\n"),
    });
  }
  const runtime = report.checks.find((c) => c.id === "runtime");
  if (runtime !== undefined && runtime.status !== "ok" && (failing(previous, "runtime") ?? "ok") === "ok") {
    out.push({ kind: "runtime", key: `monitor:runtime:${String(report.at)}`, questId: null, title: runtime.label, detail: runtime.detail });
  }
  return out;
}

function failedIncident(store: Store, q: QuestRow): Incident | null {
  const failed = store.steps.list(q.id).filter((s) => FAILED_STEPS.has(s.status));
  if (failed.length === 0) return null;
  return {
    kind: "failed",
    key: `monitor:failed:${q.id}`,
    questId: q.id,
    title: q.title,
    detail: failed.map((s) => `${s.step_id} ${s.status}${s.detail === null ? "" : `: ${s.detail.slice(0, 600)}`}`).join("\n"),
  };
}

export function failedIncidents(store: Store, since: number): Incident[] {
  return store.quests
    .all()
    .filter((q) => q.terminated === 1 && q.completed === 0 && q.updated_at >= since)
    .flatMap((q) => failedIncident(store, q) ?? []);
}
