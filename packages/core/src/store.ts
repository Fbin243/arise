import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";

const MIGRATIONS: string[] = [
  `
CREATE TABLE repos (
  id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, slug TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE quests (
  id TEXT PRIMARY KEY, repo_id TEXT NOT NULL REFERENCES repos(id),
  title TEXT NOT NULL, prompt TEXT NOT NULL, slug TEXT, branch TEXT, worktree TEXT,
  stage TEXT NOT NULL DEFAULT 'queued',
  activity TEXT NOT NULL DEFAULT 'idle',
  terminated INTEGER NOT NULL DEFAULT 0, merged INTEGER NOT NULL DEFAULT 0,
  needs_human INTEGER NOT NULL DEFAULT 0, needs_human_reason TEXT,
  session_id TEXT, fix_loops INTEGER NOT NULL DEFAULT 0, pushed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, started_at INTEGER, updated_at INTEGER NOT NULL
);
CREATE TABLE prs (
  quest_id TEXT PRIMARY KEY REFERENCES quests(id), number INTEGER NOT NULL, url TEXT NOT NULL,
  draft INTEGER NOT NULL DEFAULT 0, ci_state TEXT NOT NULL DEFAULT 'none',
  changes_requested INTEGER NOT NULL DEFAULT 0, conflict INTEGER NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 0, review_pending INTEGER NOT NULL DEFAULT 0,
  head_sha TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE verify_runs (
  id TEXT PRIMARY KEY, quest_id TEXT NOT NULL REFERENCES quests(id), ok INTEGER NOT NULL, summary TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE costs (
  id TEXT PRIMARY KEY, quest_id TEXT NOT NULL REFERENCES quests(id), agent TEXT NOT NULL,
  usd REAL NOT NULL, tokens INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE quest_events (
  id TEXT PRIMARY KEY, quest_id TEXT NOT NULL REFERENCES quests(id), kind TEXT NOT NULL, detail TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, quest_id TEXT NOT NULL REFERENCES quests(id), target TEXT NOT NULL, body TEXT NOT NULL,
  idem_key TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL
);
CREATE TABLE deliveries (id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
CREATE TABLE change_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, entity_id TEXT NOT NULL, op TEXT NOT NULL, ts INTEGER NOT NULL);
`,
  ...["quests", "prs", "verify_runs", "costs", "quest_events", "messages"].map((t) => {
    const idCol = t === "prs" ? "quest_id" : "id";
    return ["INSERT", "UPDATE"]
      .map(
        (op) =>
          `CREATE TRIGGER cdc_${t}_${op.toLowerCase()} AFTER ${op} ON ${t} BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('${t}', NEW.${idCol}, '${op.toLowerCase()}', CAST(strftime('%s','now') AS INTEGER) * 1000); END;`,
      )
      .join("\n");
  }),
  `
ALTER TABLE quests ADD COLUMN plan_mode TEXT;
ALTER TABLE quests ADD COLUMN plan_state TEXT NOT NULL DEFAULT 'none';
ALTER TABLE quests ADD COLUMN plan_text TEXT;
ALTER TABLE quests ADD COLUMN plan_input TEXT;
ALTER TABLE quests ADD COLUMN pending_questions TEXT;
ALTER TABLE quests ADD COLUMN plan_session_id TEXT;
ALTER TABLE quests ADD COLUMN question_rounds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quests ADD COLUMN revision_rounds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quests ADD COLUMN wait_since INTEGER;
`,
  `
ALTER TABLE quests ADD COLUMN pipeline TEXT NOT NULL DEFAULT 'code-quest';
CREATE TABLE quest_steps (
  quest_id TEXT NOT NULL REFERENCES quests(id),
  step_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (quest_id, step_id)
);
CREATE TRIGGER cdc_quest_steps_insert AFTER INSERT ON quest_steps BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('quest_steps', NEW.quest_id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_quest_steps_update AFTER UPDATE ON quest_steps BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('quest_steps', NEW.quest_id, 'update', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
`,
  `
ALTER TABLE costs ADD COLUMN model TEXT;
ALTER TABLE costs ADD COLUMN step TEXT;
ALTER TABLE costs ADD COLUMN session_id TEXT;
CREATE INDEX costs_created_at ON costs(created_at);
`,
];

export type StepStatus = "pending" | "running" | "success" | "fail" | "changes" | "wait" | "halted";

export interface QuestStepRow {
  quest_id: string;
  step_id: string;
  status: StepStatus;
  attempts: number;
  detail: string | null;
  updated_at: number;
}

export type PlanState = "none" | "asking" | "answered" | "approval" | "revising" | "approved";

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
  merged: number;
  needs_human: number;
  needs_human_reason: string | null;
  session_id: string | null;
  fix_loops: number;
  pushed: number;
  created_at: number;
  started_at: number | null;
  updated_at: number;
  plan_mode: string | null;
  plan_state: PlanState;
  plan_text: string | null;
  plan_input: string | null;
  pending_questions: string | null;
  plan_session_id: string | null;
  question_rounds: number;
  revision_rounds: number;
  wait_since: number | null;
  pipeline: string;
}

export interface PrRow {
  quest_id: string;
  number: number;
  url: string;
  draft: number;
  ci_state: "pending" | "success" | "failure" | "none";
  changes_requested: number;
  conflict: number;
  approved: number;
  review_pending: number;
  head_sha: string | null;
  updated_at: number;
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

  pr(questId: string): PrRow | undefined {
    return this.db.prepare("SELECT * FROM prs WHERE quest_id = ?").get(questId) as PrRow | undefined;
  }

  mustPr(questId: string): PrRow {
    const row = this.pr(questId);
    if (!row) {
      throw new Error(`pr not found: ${questId}`);
    }
    return row;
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

  pendingMessages(questId: string, target?: string): { id: string; target: string; body: string }[] {
    const sql = target
      ? "SELECT id, target, body FROM messages WHERE quest_id = ? AND status = 'pending' AND target = ? ORDER BY created_at, rowid"
      : "SELECT id, target, body FROM messages WHERE quest_id = ? AND status = 'pending' ORDER BY created_at, rowid";
    return (target ? this.db.prepare(sql).all(questId, target) : this.db.prepare(sql).all(questId)) as never;
  }

  steps(questId: string): QuestStepRow[] {
    return this.db.prepare("SELECT * FROM quest_steps WHERE quest_id = ? ORDER BY rowid").all(questId) as QuestStepRow[];
  }

  setStep(questId: string, stepId: string, status: StepStatus, detail: string | null = null): void {
    this.db
      .prepare(
        `INSERT INTO quest_steps(quest_id, step_id, status, attempts, detail, updated_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(quest_id, step_id) DO UPDATE SET status = excluded.status, detail = excluded.detail,
           attempts = quest_steps.attempts + (CASE WHEN excluded.status = 'running' THEN 1 ELSE 0 END), updated_at = excluded.updated_at`,
      )
      .run(questId, stepId, status, status === "running" ? 1 : 0, detail, Date.now());
  }

  changesSince(seq: number): { seq: number; entity: string; entity_id: string; op: string; ts: number }[] {
    return this.db.prepare("SELECT * FROM change_log WHERE seq > ? ORDER BY seq LIMIT 500").all(seq) as never;
  }

  claimDelivery(id: string): boolean {
    const r = this.db.prepare("INSERT OR IGNORE INTO deliveries(id, received_at) VALUES (?, ?)").run(id, Date.now());
    return r.changes === 1;
  }
}
