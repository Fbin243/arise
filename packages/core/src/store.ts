import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { BusEvent } from "@arise/sdk";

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
  `
CREATE TABLE quest_facts (
  quest_id TEXT NOT NULL REFERENCES quests(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (quest_id, key)
);
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key TEXT,
  payload TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX events_name_key ON events(name, key) WHERE key IS NOT NULL;
CREATE INDEX events_name_created ON events(name, created_at);
CREATE TABLE cron_state (
  job_key TEXT PRIMARY KEY,
  schedule TEXT,
  next_run_at INTEGER,
  last_run_at INTEGER,
  done INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE cron_runs (
  id TEXT PRIMARY KEY,
  job_key TEXT NOT NULL,
  job_id TEXT NOT NULL,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  detail TEXT NOT NULL DEFAULT '',
  events INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX cron_runs_job ON cron_runs(job_key, started_at);
CREATE TABLE webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  events INTEGER NOT NULL DEFAULT 0,
  actions INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX webhook_deliveries_hook ON webhook_deliveries(webhook_id, received_at);
CREATE TRIGGER cdc_quest_facts_insert AFTER INSERT ON quest_facts BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('quest_facts', NEW.quest_id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_quest_facts_update AFTER UPDATE ON quest_facts BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('quest_facts', NEW.quest_id, 'update', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_events_insert AFTER INSERT ON events BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('events', NEW.id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_cron_runs_insert AFTER INSERT ON cron_runs BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('cron_runs', NEW.id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_cron_runs_update AFTER UPDATE ON cron_runs BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('cron_runs', NEW.id, 'update', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_webhook_deliveries_insert AFTER INSERT ON webhook_deliveries BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('webhook_deliveries', NEW.id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
ALTER TABLE quests RENAME COLUMN merged TO completed;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.state', json_quote(plan_state), updated_at FROM quests WHERE plan_state != 'none';
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.text', json_quote(plan_text), updated_at FROM quests WHERE plan_text IS NOT NULL;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.input', json_quote(plan_input), updated_at FROM quests WHERE plan_input IS NOT NULL;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.questions', json_quote(pending_questions), updated_at FROM quests WHERE pending_questions IS NOT NULL;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.mode', json_quote(plan_mode), updated_at FROM quests WHERE plan_mode IS NOT NULL;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.questionRounds', CAST(question_rounds AS TEXT), updated_at FROM quests WHERE question_rounds > 0;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'plan.revisionRounds', CAST(revision_rounds AS TEXT), updated_at FROM quests WHERE revision_rounds > 0;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'session.plan', json_quote(plan_session_id), updated_at FROM quests WHERE plan_session_id IS NOT NULL;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'hint', json_object('status', 'awaiting_answers', 'lane', 'needs_you'), updated_at FROM quests WHERE plan_state = 'asking' AND completed = 0 AND terminated = 0;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT id, 'hint', json_object('status', 'awaiting_plan', 'lane', 'needs_you'), updated_at FROM quests WHERE plan_state = 'approval' AND completed = 0 AND terminated = 0;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT quest_id, 'pr.number', CAST(number AS TEXT), updated_at FROM prs;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT quest_id, 'pr.url', json_quote(url), updated_at FROM prs;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT quest_id, 'pr.headSha', json_quote(head_sha), updated_at FROM prs WHERE head_sha IS NOT NULL;
INSERT INTO quest_facts(quest_id, key, value, updated_at) SELECT quest_id, 'verify.ok', CASE ok WHEN 1 THEN 'true' ELSE 'false' END, created_at FROM verify_runs v WHERE rowid = (SELECT MAX(rowid) FROM verify_runs WHERE quest_id = v.quest_id);
`,
  `
ALTER TABLE cron_state ADD COLUMN state TEXT;
`,
  `
CREATE TABLE watch_instances (
  id TEXT PRIMARY KEY, key TEXT UNIQUE, watcher_id TEXT NOT NULL, params TEXT NOT NULL DEFAULT '{}', origin TEXT NOT NULL,
  quest_id TEXT, session_id TEXT, deliver TEXT, every_ms INTEGER NOT NULL, expires_at INTEGER, state TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active', stop_reason TEXT, last_run_at INTEGER, last_error TEXT,
  runs INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX watch_instances_quest ON watch_instances(quest_id);
CREATE TABLE watch_runs (
  id TEXT PRIMARY KEY, instance_id TEXT NOT NULL, status TEXT NOT NULL, started_at INTEGER NOT NULL,
  finished_at INTEGER, detail TEXT NOT NULL DEFAULT '', events INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX watch_runs_instance ON watch_runs(instance_id, started_at);
CREATE TRIGGER cdc_watch_instances_insert AFTER INSERT ON watch_instances BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('watch_instances', NEW.id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_watch_instances_update AFTER UPDATE ON watch_instances BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('watch_instances', NEW.id, 'update', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_watch_instances_delete AFTER DELETE ON watch_instances BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('watch_instances', OLD.id, 'delete', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_watch_runs_insert AFTER INSERT ON watch_runs BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('watch_runs', NEW.instance_id, 'insert', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
CREATE TRIGGER cdc_watch_runs_update AFTER UPDATE ON watch_runs BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('watch_runs', NEW.instance_id, 'update', CAST(strftime('%s','now') AS INTEGER) * 1000); END;
`,
  `
ALTER TABLE watch_instances ADD COLUMN unhealthy_at INTEGER; ALTER TABLE quest_steps ADD COLUMN entered_at INTEGER;
`,
];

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
