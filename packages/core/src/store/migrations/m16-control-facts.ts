import type { Database } from "bun:sqlite";

const QUEST_SCOPE = "@quest";

type ControlKey =
  | { kind: "retry" | "resume" | "quota"; step: string }
  | { kind: "loops"; step: string; outcome: string }
  | { kind: "waitSince" | "waitHandled"; step: string }
  | { kind: "session"; name: string }
  | { kind: "pause" | "hint" | "rerun" }
  | { kind: "mark"; step: string; name: string };

interface FactRow {
  quest_id: string;
  key: string;
  value: string;
}

interface Acc {
  attempts: number;
  loops: number;
  waitingSince: number | null;
  pausedUntil: number | null;
  sessionId: string | null;
  data: Record<string, unknown>;
}

const COUNTERS = ["retry", "resume", "quota"] as const;
const QUEST_MARKS = new Set(["blocked", "paused"]);
const RESERVED_PREFIXES = ["retry.", "resume.", "quota.", "loops.", "wait.", "session.", "remind.", "alert."];
const RESERVED_NAMES = new Set(["pause", "hint", "rerun"]);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

function numberOr(value: unknown, orElse: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : orElse;
}

function fallback(key: string): ControlKey {
  return { kind: "mark", step: QUEST_SCOPE, name: key };
}

function loopsOf(rest: string, key: string): ControlKey {
  const dot = rest.lastIndexOf(".");
  return dot > 0 ? { kind: "loops", step: rest.slice(0, dot), outcome: rest.slice(dot + 1) } : fallback(key);
}

function waitOf(rest: string, key: string): ControlKey {
  if (rest.endsWith(".since") && rest.length > 6) return { kind: "waitSince", step: rest.slice(0, -6) };
  if (rest.endsWith(".handled") && rest.length > 8) return { kind: "waitHandled", step: rest.slice(0, -8) };
  return fallback(key);
}

function remindOf(rest: string, key: string): ControlKey {
  if (QUEST_MARKS.has(rest)) return fallback(key);
  return { kind: "mark", step: rest, name: "remind" };
}

function prefixed(key: string): ControlKey | undefined {
  for (const kind of COUNTERS) {
    const prefix = `${kind}.`;
    if (key.startsWith(prefix) && key.length > prefix.length) return { kind, step: key.slice(prefix.length) };
  }
  if (key.startsWith("loops.")) return loopsOf(key.slice(6), key);
  if (key.startsWith("wait.")) return waitOf(key.slice(5), key);
  if (key.startsWith("session.") && key.length > 8) return { kind: "session", name: key.slice(8) };
  if (key.startsWith("remind.") && key.length > 7) return remindOf(key.slice(7), key);
  if (key.startsWith("alert.stuck.") && key.length > 12) return { kind: "mark", step: key.slice(12), name: "alert.stuck" };
  return undefined;
}

function isReserved(key: string): boolean {
  return RESERVED_NAMES.has(key) || RESERVED_PREFIXES.some((p) => key.startsWith(p));
}

function controlOf(key: string): ControlKey | undefined {
  if (key === "pause" || key === "hint" || key === "rerun") return { kind: key };
  return prefixed(key) ?? (isReserved(key) ? fallback(key) : undefined);
}

function stepOf(control: ControlKey): string {
  switch (control.kind) {
    case "pause":
    case "hint":
    case "rerun":
      return QUEST_SCOPE;
    case "session":
      return control.name;
    default:
      return control.step;
  }
}

function fresh(): Acc {
  return { attempts: 0, loops: 0, waitingSince: null, pausedUntil: null, sessionId: null, data: {} };
}

function applyControl(acc: Acc, control: ControlKey, value: unknown): void {
  switch (control.kind) {
    case "retry":
      acc.attempts = numberOr(value, 0);
      return;
    case "resume":
      acc.data["resumes"] = numberOr(value, 0);
      return;
    case "quota":
      acc.data["quotas"] = numberOr(value, 0);
      return;
    case "loops": {
      const count = numberOr(value, 0);
      acc.data["loops"] = { ...recordOf(acc.data["loops"]), [control.outcome]: count };
      acc.loops = Object.values(recordOf(acc.data["loops"])).reduce<number>((a, b) => a + numberOr(b, 0), 0);
      return;
    }
    case "waitSince":
      acc.waitingSince = typeof value === "number" ? value : null;
      return;
    case "waitHandled":
      acc.data["handled"] = Array.isArray(value) ? value : [];
      return;
    case "session":
      acc.sessionId = typeof value === "string" ? value : null;
      return;
    case "pause": {
      acc.data["pause"] = value;
      const until = recordOf(value)["until"];
      acc.pausedUntil = typeof until === "number" ? until : null;
      return;
    }
    case "hint":
      acc.data["hint"] = value;
      return;
    case "rerun":
      if (value === true) acc.data["rerun"] = true;
      return;
    case "mark":
      acc.data["marks"] = { ...recordOf(acc.data["marks"]), [control.name]: value };
      return;
  }
}

export function moveControlFacts(db: Database): void {
  const rows = db.query<FactRow, []>("SELECT quest_id, key, value FROM quest_facts").all();
  const states = new Map<string, { questId: string; stepId: string; acc: Acc }>();
  const doomed: FactRow[] = [];
  for (const row of rows) {
    const control = controlOf(row.key);
    if (control === undefined) continue;
    const stepId = stepOf(control);
    const id = `${row.quest_id}\u0000${stepId}`;
    const slot = states.get(id) ?? { questId: row.quest_id, stepId, acc: fresh() };
    applyControl(slot.acc, control, parseJson(row.value));
    states.set(id, slot);
    doomed.push(row);
  }
  const insert = db.prepare(
    "INSERT INTO step_state(quest_id, step_id, attempts, loops, waiting_since, paused_until, session_id, data_json) VALUES (?,?,?,?,?,?,?,?)",
  );
  for (const { questId, stepId, acc } of states.values()) {
    insert.run(questId, stepId, acc.attempts, acc.loops, acc.waitingSince, acc.pausedUntil, acc.sessionId, JSON.stringify(acc.data));
  }
  const remove = db.prepare("DELETE FROM quest_facts WHERE quest_id = ? AND key = ?");
  for (const row of doomed) remove.run(row.quest_id, row.key);
}
