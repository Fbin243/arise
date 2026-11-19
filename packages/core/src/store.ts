import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { BusEvent } from "@arise/sdk";
import { MIGRATIONS } from "./migrations.js";

export type StepStatus = "pending" | "running" | "success" | "fail" | "changes" | "wait" | "halted" | "timeout";

export interface QuestStepRow {
  quest_id: string;
  step_id: string;
  status: StepStatus;
  attempts: number;
  detail: string | null;
  updated_at: number;
  entered_at: number | null;
}

export interface QuestRow {
  id: string;
  repo_id: string;
  title: string;
  prompt: string;
  slug: string | null;
  branch: string | null;
  worktree: string | null;
  stage: string;
  activity: string;
  terminated: number;
  completed: number;
  needs_human: number;
  needs_human_reason: string | null;
  session_id: string | null;
  fix_loops: number;
  pushed: number;
  created_at: number;
  started_at: number | null;
  updated_at: number;
  wait_since: number | null;
  pipeline: string;
}

interface EventRow {
  id: string;
  name: string;
  key: string | null;
  payload: string;
  source: string;
  created_at: number;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toBusEvent(r: EventRow): BusEvent {
  const payload = parseJson(r.payload);
  const record = typeof payload === "object" && payload !== null && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  return { id: r.id, name: r.name, key: r.key, payload: record, source: r.source, createdAt: r.created_at };
}

type SqlParam = string | number | bigint | boolean | null | undefined | Uint8Array;

const bind = (params: SqlParam[]) => params.map((p) => p ?? null);

export interface SqlStatement {
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
  run(...params: SqlParam[]): { changes: number };
}

export class SqlDb {
  constructor(private readonly raw: Database) {}

  prepare(sql: string): SqlStatement {
    const stmt = this.raw.prepare(sql);
    return {
      get: (...params) => stmt.get(...bind(params)) ?? undefined,
      all: (...params) => stmt.all(...bind(params)),
      run: (...params) => stmt.run(...bind(params)),
    };
  }

  exec(sql: string): void {
    this.raw.run(sql);
  }

  transaction<T>(fn: () => T): () => T {
    return this.raw.transaction(fn);
  }

  close(): void {
    this.raw.close();
  }
}

export class Store {
  readonly db: SqlDb;
  constructor(file = ":memory:") {
    this.db = new SqlDb(new Database(file, { strict: true }));
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec("CREATE TABLE IF NOT EXISTS _migrations (idx INTEGER PRIMARY KEY)");
    const done = new Set((this.db.prepare("SELECT idx FROM _migrations").all() as { idx: number }[]).map((r) => r.idx));
    MIGRATIONS.forEach((sql, idx) => {
      if (done.has(idx)) return;
      this.db.transaction(() => {
        this.db.exec(sql);
        this.db.prepare("INSERT INTO _migrations(idx) VALUES (?)").run(idx);
      })();
    });
  }

  close(): void {
    this.db.close();
  }

  id(): string {
    return randomUUID();
  }

  addRepo(path: string, name: string): string {
    const existing = this.db.prepare("SELECT id FROM repos WHERE path = ?").get(path) as { id: string } | undefined;
    if (existing) return existing.id;
    const id = this.id();
    this.db.prepare("INSERT INTO repos(id, path, name, created_at) VALUES (?,?,?,?)").run(id, path, name, Date.now());
    return id;
  }

  repo(id: string): { id: string; path: string; name: string } | undefined {
    return this.db.prepare("SELECT id, path, name FROM repos WHERE id = ?").get(id) as never;
  }

  mustRepo(id: string): { id: string; path: string; name: string } {
    const row = this.repo(id);
    if (!row) {
      throw new Error(`repo not found: ${id}`);
    }
    return row;
  }

  repos(): { id: string; path: string; name: string }[] {
    return this.db.prepare("SELECT id, path, name FROM repos ORDER BY name").all() as never;
  }

  quest(id: string): QuestRow | undefined {
    return this.db.prepare("SELECT * FROM quests WHERE id = ?").get(id) as QuestRow | undefined;
  }

  mustQuest(id: string): QuestRow {
    const row = this.quest(id);
    if (!row) {
      throw new Error(`quest not found: ${id}`);
    }
    return row;
  }

  quests(): QuestRow[] {
    return this.db.prepare("SELECT * FROM quests ORDER BY created_at DESC").all() as QuestRow[];
  }

  events(questId: string): { id: string; kind: string; detail: string; ts: number }[] {
    return this.db.prepare("SELECT id, kind, detail, ts FROM quest_events WHERE quest_id = ? ORDER BY ts, rowid").all(questId) as never;
  }

  costOfQuest(questId: string): number {
    return (this.db.prepare("SELECT COALESCE(SUM(usd),0) AS s FROM costs WHERE quest_id = ?").get(questId) as { s: number }).s;
  }

  costSince(ts: number): number {
    return (this.db.prepare("SELECT COALESCE(SUM(usd),0) AS s FROM costs WHERE created_at >= ?").get(ts) as { s: number }).s;
  }

  steps(questId: string): QuestStepRow[] {
    return this.db.prepare("SELECT * FROM quest_steps WHERE quest_id = ? ORDER BY rowid").all(questId) as QuestStepRow[];
  }

  waitingQuestIds(): string[] {
    const rows = this.db.prepare("SELECT DISTINCT quest_id FROM quest_steps WHERE status = 'wait'").all() as { quest_id: string }[];
    return rows.map((r) => r.quest_id);
  }

  setStep(questId: string, stepId: string, status: StepStatus, detail: string | null = null): void {
    this.db
      .prepare(
        `INSERT INTO quest_steps(quest_id, step_id, status, attempts, detail, updated_at, entered_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(quest_id, step_id) DO UPDATE SET status = excluded.status, detail = excluded.detail,
           attempts = quest_steps.attempts + (CASE WHEN excluded.status = 'running' THEN 1 ELSE 0 END), updated_at = excluded.updated_at,
           entered_at = CASE WHEN excluded.status = 'running' THEN excluded.updated_at ELSE quest_steps.entered_at END`,
      )
      .run(questId, stepId, status, status === "running" ? 1 : 0, detail, Date.now(), status === "running" ? Date.now() : null);
  }

  changesSince(seq: number): { seq: number; entity: string; entity_id: string; op: string; ts: number }[] {
    return this.db.prepare("SELECT * FROM change_log WHERE seq > ? ORDER BY seq LIMIT 500").all(seq) as never;
  }

  fact(questId: string, key: string): unknown {
    const row = this.db.prepare("SELECT value FROM quest_facts WHERE quest_id = ? AND key = ?").get(questId, key) as
      | { value: string }
      | undefined;
    return row === undefined ? undefined : parseJson(row.value);
  }

  facts(questId: string): Record<string, unknown> {
    const rows = this.db.prepare("SELECT key, value FROM quest_facts WHERE quest_id = ? ORDER BY key").all(questId) as {
      key: string;
      value: string;
    }[];
    return Object.fromEntries(rows.map((r) => [r.key, parseJson(r.value)]));
  }

  setFact(questId: string, key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO quest_facts(quest_id, key, value, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(quest_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(questId, key, JSON.stringify(value ?? null), Date.now());
  }

  removeFact(questId: string, key: string): void {
    this.db.prepare("DELETE FROM quest_facts WHERE quest_id = ? AND key = ?").run(questId, key);
  }

  removeFactsLike(questId: string, prefix: string): void {
    this.db.prepare("DELETE FROM quest_facts WHERE quest_id = ? AND key LIKE ?").run(questId, `${prefix}%`);
  }

  addEvent(e: { name: string; payload: Record<string, unknown>; key?: string; source: string }): BusEvent | undefined {
    const id = this.id();
    const createdAt = Date.now();
    const r = this.db
      .prepare("INSERT OR IGNORE INTO events(id, name, key, payload, source, created_at) VALUES (?,?,?,?,?,?)")
      .run(id, e.name, e.key ?? null, JSON.stringify(e.payload), e.source, createdAt);
    if (r.changes === 0) {
      if (e.key !== undefined) this.db.prepare("UPDATE events SET created_at = ? WHERE name = ? AND key = ?").run(createdAt, e.name, e.key);
      return undefined;
    }
    return { id, name: e.name, key: e.key ?? null, payload: e.payload, source: e.source, createdAt };
  }

  removeEvent(name: string, key: string): void {
    this.db.prepare("DELETE FROM events WHERE name = ? AND key = ?").run(name, key);
  }

  childQuestIds(parentId: string): string[] {
    const rows = this.db
      .prepare("SELECT quest_id FROM quest_facts WHERE key = 'intake.parent' AND value = ?")
      .all(JSON.stringify(parentId)) as { quest_id: string }[];
    return rows.map((r) => r.quest_id);
  }

  busEvents(names: string[], since: number): BusEvent[] {
    if (names.length === 0) return [];
    const marks = names.map(() => "?").join(",");
    const rows = this.db
      .prepare(`SELECT * FROM events WHERE name IN (${marks}) AND created_at >= ? ORDER BY created_at, rowid`)
      .all(...names, since) as EventRow[];
    return rows.map(toBusEvent);
  }

  recentEvents(limit: number): BusEvent[] {
    const rows = this.db.prepare("SELECT * FROM events ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit) as EventRow[];
    return rows.map(toBusEvent);
  }

  claimDelivery(id: string): boolean {
    const r = this.db.prepare("INSERT OR IGNORE INTO deliveries(id, received_at) VALUES (?, ?)").run(id, Date.now());
    return r.changes === 1;
  }
}
