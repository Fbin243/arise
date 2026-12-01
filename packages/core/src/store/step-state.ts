import { type Selectable, sql } from "kysely";
import type { Db } from "./db.js";
import { numberOr, recordFromText, recordOf } from "./json.js";
import { QUEST_SCOPE } from "./reserved-keys.js";
import type { StepStateName, StepStateTable } from "./schema.js";

export type CounterKind = "retry" | "resume" | "quota";

export interface StepStateRow {
  questId: string;
  stepId: string;
  attempts: number;
  loops: number;
  waitingSince: number | null;
  pausedUntil: number | null;
  sessionId: string | null;
  state: StepStateName;
  data: Record<string, unknown>;
}

type Columns = Pick<
  Selectable<StepStateTable>,
  "attempts" | "loops" | "waiting_since" | "paused_until" | "session_id" | "data_json" | "state"
>;

function toRow(r: Selectable<StepStateTable>): StepStateRow {
  return {
    questId: r.quest_id,
    stepId: r.step_id,
    attempts: r.attempts,
    loops: r.loops,
    waitingSince: r.waiting_since,
    pausedUntil: r.paused_until,
    sessionId: r.session_id,
    state: r.state,
    data: recordFromText(r.data_json),
  };
}

function without(data: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([k]) => k !== key));
}

export class StepStateRepo {
  constructor(private readonly db: Db) {}

  private read(questId: string, stepId: string): Selectable<StepStateTable> | undefined {
    return this.db.get(this.db.qb.selectFrom("step_state").selectAll().where("quest_id", "=", questId).where("step_id", "=", stepId));
  }

  get(questId: string, stepId: string): StepStateRow | undefined {
    const row = this.read(questId, stepId);
    return row === undefined ? undefined : toRow(row);
  }

  list(questId: string): StepStateRow[] {
    return this.db.all(this.db.qb.selectFrom("step_state").selectAll().where("quest_id", "=", questId).orderBy("step_id")).map(toRow);
  }

  state(questId: string, stepId: string): StepStateName {
    return this.read(questId, stepId)?.state ?? "pending";
  }

  states(questId: string): Map<string, StepStateName> {
    return new Map(this.list(questId).flatMap((r) => (r.stepId === QUEST_SCOPE ? [] : [[r.stepId, r.state] as const])));
  }

  setState(questId: string, stepId: string, state: StepStateName): void {
    this.save(questId, stepId, { state });
  }

  private data(questId: string, stepId: string): Record<string, unknown> {
    return recordFromText(this.read(questId, stepId)?.data_json);
  }

  private save(questId: string, stepId: string, change: Partial<Columns>): void {
    const cur = this.read(questId, stepId);
    const row: Columns = {
      attempts: cur?.attempts ?? 0,
      loops: cur?.loops ?? 0,
      waiting_since: cur?.waiting_since ?? null,
      paused_until: cur?.paused_until ?? null,
      session_id: cur?.session_id ?? null,
      data_json: cur?.data_json ?? "{}",
      state: cur?.state ?? "pending",
      ...change,
    };
    this.db.run(
      this.db.qb
        .insertInto("step_state")
        .values({ quest_id: questId, step_id: stepId, ...row })
        .onConflict((oc) => oc.columns(["quest_id", "step_id"]).doUpdateSet(row)),
    );
  }

  private patchData(
    questId: string,
    stepId: string,
    fn: (data: Record<string, unknown>) => Record<string, unknown>,
    change: Partial<Columns> = {},
  ): void {
    this.save(questId, stepId, { ...change, data_json: JSON.stringify(fn(this.data(questId, stepId))) });
  }

  counter(questId: string, stepId: string, kind: CounterKind): number {
    if (kind === "retry") return this.read(questId, stepId)?.attempts ?? 0;
    return numberOr(this.data(questId, stepId)[kind === "resume" ? "resumes" : "quotas"], 0);
  }

  setCounter(questId: string, stepId: string, kind: CounterKind, value: number): void {
    if (value === 0 && this.read(questId, stepId) === undefined) return;
    if (kind === "retry") this.save(questId, stepId, { attempts: value });
    else this.patchData(questId, stepId, (d) => ({ ...d, [kind === "resume" ? "resumes" : "quotas"]: value }));
  }

  clearCounters(questId: string, stepId: string): void {
    if (this.read(questId, stepId) === undefined) return;
    this.patchData(questId, stepId, (d) => without(without(d, "resumes"), "quotas"), { attempts: 0 });
  }

  clearAllCounters(questId: string): void {
    for (const row of this.list(questId)) this.clearCounters(questId, row.stepId);
  }

  waitingSince(questId: string, stepId: string): number | undefined {
    return this.read(questId, stepId)?.waiting_since ?? undefined;
  }

  setWaitingSince(questId: string, stepId: string, at: number): void {
    this.save(questId, stepId, { waiting_since: at });
  }

  handled(questId: string, stepId: string): string[] {
    const value = this.data(questId, stepId)["handled"];
    return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
  }

  setHandled(questId: string, stepId: string, ids: string[]): void {
    this.patchData(questId, stepId, (d) => ({ ...d, handled: ids }));
  }

  loopCount(questId: string, stepId: string, outcome: string): number {
    return numberOr(recordOf(this.data(questId, stepId)["loops"])[outcome], 0);
  }

  loopCounts(questId: string, stepId: string): Record<string, number> {
    return Object.fromEntries(Object.entries(recordOf(this.data(questId, stepId)["loops"])).map(([k, v]) => [k, numberOr(v, 0)]));
  }

  bumpLoop(questId: string, stepId: string, outcome: string): number {
    const next = this.loopCount(questId, stepId, outcome) + 1;
    const counts = { ...this.loopCounts(questId, stepId), [outcome]: next };
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    this.patchData(questId, stepId, (d) => ({ ...d, loops: counts }), { loops: total });
    return next;
  }

  session(questId: string, name: string): string | undefined {
    return this.sessions(questId).find((session) => session.name === name)?.sessionId;
  }

  setSession(questId: string, name: string, sessionId: string, origin: { agent?: string; step?: string | undefined } = {}): void {
    this.patchData(questId, QUEST_SCOPE, (data) => ({
      ...data,
      conversations: { ...recordOf(data["conversations"]), [name]: { sessionId, ...origin } },
    }));
  }

  sessions(questId: string): { name: string; sessionId: string; agent?: string; step?: string }[] {
    const named = Object.entries(recordOf(this.data(questId, QUEST_SCOPE)["conversations"])).flatMap(([name, value]) => {
      const row = recordOf(value);
      if (typeof row["sessionId"] !== "string") return [];
      return [
        {
          name,
          sessionId: row["sessionId"],
          ...(typeof row["agent"] === "string" ? { agent: row["agent"] } : {}),
          ...(typeof row["step"] === "string" ? { step: row["step"] } : {}),
        },
      ];
    });
    return [
      ...named,
      ...this.list(questId).flatMap((r) =>
        r.sessionId === null || named.some((session) => session.name === r.stepId) ? [] : [{ name: r.stepId, sessionId: r.sessionId }],
      ),
    ];
  }

  clearSessions(questId: string): void {
    this.patchData(questId, QUEST_SCOPE, (data) => without(data, "conversations"));
    this.db.run(
      this.db.qb.updateTable("step_state").set({ session_id: null }).where("quest_id", "=", questId).where("session_id", "is not", null),
    );
  }

  pause(questId: string): unknown {
    return this.data(questId, QUEST_SCOPE)["pause"];
  }

  setPause(questId: string, pause: object): void {
    const until = recordOf(pause)["until"];
    this.patchData(questId, QUEST_SCOPE, (d) => ({ ...d, pause }), { paused_until: typeof until === "number" ? until : null });
  }

  clearPause(questId: string): void {
    if (this.read(questId, QUEST_SCOPE) === undefined) return;
    this.patchData(questId, QUEST_SCOPE, (d) => without(d, "pause"), { paused_until: null });
  }

  pausedQuests(): { questId: string; pause: unknown }[] {
    const rows = this.db.all(
      this.db.qb
        .selectFrom("step_state")
        .select(["quest_id", "data_json"])
        .where("step_id", "=", QUEST_SCOPE)
        .where(sql`json_extract(data_json, '$.pause')`, "is not", null)
        .orderBy("quest_id"),
    );
    return rows.map((r) => ({ questId: r.quest_id, pause: recordFromText(r.data_json)["pause"] }));
  }

  hint(questId: string): unknown {
    return this.data(questId, QUEST_SCOPE)["hint"];
  }

  setHint(questId: string, hint: object | null): void {
    if (hint === null && this.read(questId, QUEST_SCOPE) === undefined) return;
    this.patchData(questId, QUEST_SCOPE, (d) => (hint === null ? without(d, "hint") : { ...d, hint }));
  }

  rerun(questId: string): boolean {
    return this.data(questId, QUEST_SCOPE)["rerun"] === true;
  }

  setRerun(questId: string, on: boolean): void {
    if (!on && this.read(questId, QUEST_SCOPE) === undefined) return;
    this.patchData(questId, QUEST_SCOPE, (d) => (on ? { ...d, rerun: true } : without(d, "rerun")));
  }

  mark(questId: string, stepId: string, name: string): unknown {
    return recordOf(this.data(questId, stepId)["marks"])[name];
  }

  setMark(questId: string, stepId: string, name: string, value: unknown): void {
    this.patchData(questId, stepId, (d) => ({ ...d, marks: { ...recordOf(d["marks"]), [name]: value } }));
  }

  clearMarks(questId: string, stepId: string, prefixes: readonly string[]): void {
    if (this.read(questId, stepId) === undefined) return;
    const keep = ([name]: [string, unknown]): boolean => !prefixes.some((prefix) => name === prefix || name.startsWith(`${prefix}.`));
    this.patchData(questId, stepId, (d) => ({ ...d, marks: Object.fromEntries(Object.entries(recordOf(d["marks"])).filter(keep)) }));
  }
}
