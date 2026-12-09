import { DoctorConfigSchema } from "@arise/builtins";
import { type QuestRow, type Store, sessionActivityAt } from "@arise/core";
import { z } from "zod";
import { ignoreFailure } from "@arise/sdk/ports";
import type { ConfigRuntime, QuestRuntime } from "./config-runtime.js";
import { type Kernel, runtimeScopeOf } from "./kernel.js";
import { detectQuest, type QuestFinding } from "./quest-detector.js";

const FindingSchema = z.object({
  reason: z.enum(["repeated_failure", "cycle", "idle", "blocked", "gate"]),
  detail: z.string(),
  step: z.string().nullable(),
  evidence: z.array(z.string()),
  count: z.number(),
  key: z.string(),
});
const SignalSchema = z.object({ signature: z.string(), findings: z.array(FindingSchema) });

function signature(store: Store, q: QuestRow): string {
  return JSON.stringify([
    q.completed,
    q.terminated,
    q.needs_human,
    q.needs_human_reason,
    store.steps.list(q.id).map((s) => [s.step_id, s.status, s.updated_at, s.attempts]),
    [...store.stepState.states(q.id)],
  ]);
}

export function questHealth(store: Store, q: QuestRow) {
  const parsed = SignalSchema.safeParse(store.facts.all(q.id)["doctor.signal"]);
  if (!parsed.success || q.completed || q.terminated || parsed.data.signature !== signature(store, q)) return null;
  const stuck = parsed.data.findings.filter((f) => f.reason !== "gate");
  const reminders = parsed.data.findings.filter((f) => f.reason === "gate");
  if (stuck.length + reminders.length === 0) return null;
  return { stuck, reminders };
}

export function healthFindings(store: Store) {
  return store.quests.all().flatMap((q) => {
    const health = questHealth(store, q);
    return health === null ? [] : [{ quest: q.id, title: q.title, ...health }];
  });
}

function inspect(k: Kernel, runtime: QuestRuntime, q: QuestRow, now: number) {
  const def = runtime.pipeline.definition(q.id);
  const sessions = [q.session_id, ...k.store.stepState.sessions(q.id).map((s) => s.sessionId)];
  const activityAt = Math.max(
    0,
    ...sessions.filter((s): s is string => s !== null).map((s) => sessionActivityAt(runtimeScopeOf(k), s) ?? 0),
  );
  return detectQuest(
    {
      quest: q,
      events: k.store.questEvents.recent(q.id, 256),
      transitions: k.store.transitions.recent(q.id, 256),
      steps: k.store.steps.list(q.id),
      gates: new Set(def.steps.filter((s) => s.uses === "approval").map((s) => s.id)),
      now,
      activityAt,
    },
    runtime.config.modules["doctor"] ?? {},
  );
}

export interface HealthIncident {
  quest: QuestRow;
  finding: QuestFinding;
}

async function publish(k: Kernel, q: QuestRow, findings: QuestFinding[]): Promise<QuestFinding[]> {
  const signal = { signature: signature(k.store, q), findings };
  if (JSON.stringify(k.store.facts.all(q.id)["doctor.signal"]) !== JSON.stringify(signal)) {
    k.store.facts.set(q.id, "doctor.signal", signal);
  }
  const fresh: QuestFinding[] = [];
  for (const f of findings) {
    const name = f.reason === "gate" ? "arise.quest.reminder" : "arise.quest.stuck";
    const key = `quest-doctor:${q.id}:${f.key}`;
    if (k.store.events.byKey(name, key) !== undefined) continue;
    fresh.push(f);
    k.bus.emit(name, { quest: q.id, ...f }, { key, source: "quest-doctor" });
    k.life.event(q.id, f.reason === "gate" ? "doctor.reminder" : "doctor.stuck", JSON.stringify(f));
    await ignoreFailure(k.channels.deliver([], { questId: q.id, kind: "needs_human", title: q.title, text: f.detail }), (message) => {
      k.life.event(q.id, "doctor.notify_error", message);
    });
  }
  return fresh;
}

export async function scanQuestHealth(k: Kernel, config: ConfigRuntime, now: number): Promise<HealthIncident[]> {
  const incidents: HealthIncident[] = [];
  for (const q of k.store.quests.all()) {
    if (q.completed || q.terminated) continue;
    const runtime = config.runtimeFor(q);
    if (runtime === undefined) continue;
    const settings = DoctorConfigSchema.safeParse(runtime.config.modules["doctor"] ?? {});
    if (!settings.success || !settings.data.enabled) continue;
    const fresh = await publish(k, q, inspect(k, runtime, q, now));
    for (const finding of fresh) incidents.push({ quest: q, finding });
  }
  return incidents;
}
