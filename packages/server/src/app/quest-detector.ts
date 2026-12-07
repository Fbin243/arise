import { createHash } from "node:crypto";
import { DoctorConfigSchema } from "@arise/builtins";
import type { QuestRow, Store } from "@arise/core";
import type { z } from "zod";

type Settings = z.output<typeof DoctorConfigSchema>;
type Timeline = ReturnType<Store["questEvents"]["list"]>;
type Transitions = ReturnType<Store["transitions"]["list"]>;

export interface QuestFinding {
  reason: "repeated_failure" | "cycle" | "idle" | "blocked" | "gate";
  detail: string;
  step: string | null;
  evidence: string[];
  count: number;
  key: string;
}

export interface DetectionInput {
  quest: QuestRow;
  events: Timeline;
  transitions: Transitions;
  steps: ReturnType<Store["steps"]["list"]>;
  gates: Set<string>;
  now: number;
  activityAt?: number;
}

function finding(reason: QuestFinding["reason"], detail: string, evidence: string[]): QuestFinding {
  const key = createHash("sha256").update(`${reason}:${detail}`).digest("hex").slice(0, 24);
  return { reason, detail, evidence, count: evidence.length, key, step: null };
}

function normalized(detail: string): string {
  return detail
    .toLowerCase()
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, "<id>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

function repeated(input: DetectionInput, config: Settings): QuestFinding[] {
  const groups = new Map<string, Timeline>();
  const lastSuccess = input.transitions.findLast((t) => t.to === "succeeded")?.at ?? 0;
  for (const event of input.events) {
    if (event.ts < lastSuccess || !["quest.blocked", "retry", "failed", "timeout", "step.fail", "step.revise"].includes(event.kind))
      continue;
    const key = `${event.kind}:${normalized(event.detail)}`;
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .filter(([, group]) => group.length >= config.repeatFailures)
    .map(([key, group]) =>
      finding(
        "repeated_failure",
        `Repeated failure: ${key}`,
        group.map((e) => e.id),
      ),
    );
}

function cycle(input: DetectionInput, config: Settings): QuestFinding[] {
  const rows = input.transitions.filter((t) => t.to === "running");
  if (!input.transitions.some((t) => t.event === "outcome:revise" || t.event === "outcome:fail")) return [];
  for (let size = 2; size <= 12; size++) {
    const tail = rows.slice(-size * config.repeatCycles);
    if (tail.length < size * config.repeatCycles) continue;
    if (!tail.every((t, index) => t.stepId === tail[index % size]?.stepId)) continue;
    const names = tail.slice(0, size).map((t) => t.stepId);
    if (new Set(names).size < 2) continue;
    const canonical = names.map((_, index) => [...names.slice(index), ...names.slice(0, index)].join(" → ")).sort()[0] ?? "";
    return [
      finding(
        "cycle",
        `Repeated step cycle: ${canonical}`,
        tail.map((t) => `transition:${t.id}`),
      ),
    ];
  }
  return [];
}

function timed(input: DetectionInput, config: Settings): QuestFinding[] {
  const result: QuestFinding[] = [];
  const lastEvent = input.events.filter((e) => !e.kind.startsWith("doctor.") && e.kind !== "watchdog").at(-1);
  for (const step of input.steps) {
    const since = step.entered_at ?? step.updated_at;
    const gate = step.status === "wait" && input.gates.has(step.step_id);
    const idle =
      step.status === "running" &&
      input.now - Math.max(step.updated_at, lastEvent?.ts ?? 0, input.activityAt ?? 0) >= config.idleMinutes * 60_000;
    if (!idle && !(gate && input.now - since >= config.gateHours * 3_600_000)) continue;
    const reason = gate ? "gate" : "idle";
    result.push({
      ...finding(reason, `${gate ? "Gate waiting" : "No activity"}: ${step.step_id}`, [lastEvent?.id ?? `step:${step.step_id}:${since}`]),
      step: step.step_id,
    });
  }
  return result;
}

function blocked(input: DetectionInput, config: Settings): QuestFinding[] {
  const q = input.quest;
  if (!q.needs_human || input.now - (q.wait_since ?? q.updated_at) < config.blockedHours * 3_600_000) return [];
  return [finding("blocked", `Blocked: ${q.needs_human_reason ?? "needs human"}`, [`quest:${q.id}:${q.wait_since ?? q.updated_at}`])];
}

export function detectQuest(input: DetectionInput, raw: unknown): QuestFinding[] {
  const config = DoctorConfigSchema.parse(raw);
  if (!config.enabled || input.quest.completed || input.quest.terminated) return [];
  return [...repeated(input, config), ...cycle(input, config), ...timed(input, config), ...blocked(input, config)];
}
