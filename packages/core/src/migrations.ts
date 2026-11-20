import type { Database } from "bun:sqlite";
import { moveControlFacts } from "./store/migrations/m16-control-facts.js";
import { moveOutputFacts } from "./store/migrations/m17-output-facts.js";

export type Migration = string | { sql: string; foreignKeys: false } | { run: (db: Database) => void };

const QUEST_COLUMNS =
  "id, repo_id, title, prompt, slug, branch, worktree, stage, activity, terminated, completed, needs_human, needs_human_reason, session_id, fix_loops, pushed, created_at, started_at, updated_at, wait_since, pipeline";

function cdcTrigger(table: string, op: "insert" | "update", idColumn: string): string {
  return `CREATE TRIGGER cdc_${table}_${op} AFTER ${op.toUpperCase()} ON ${table} BEGIN INSERT INTO change_log(entity, entity_id, op, ts) VALUES ('${table}', NEW.${idColumn}, '${op}', CAST(strftime('%s','now') AS INTEGER) * 1000); END;`;
}

export const MIGRATIONS: Migration[] = [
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
  `
INSERT INTO cron_runs(id, job_key, job_id, trigger, status, started_at, finished_at, detail, events)
  SELECT r.id, 'watch:' || r.instance_id, COALESCE(i.watcher_id, ''), 'scheduled', r.status, r.started_at, r.finished_at, r.detail, r.events
  FROM watch_runs r LEFT JOIN watch_instances i ON i.id = r.instance_id;
DROP TABLE watch_runs;
`,
  `
CREATE TABLE quest_links (
  parent_id TEXT NOT NULL REFERENCES quests(id),
  child_id TEXT NOT NULL REFERENCES quests(id),
  kind TEXT NOT NULL,
  PRIMARY KEY (parent_id, child_id, kind)
);
CREATE INDEX quest_links_child ON quest_links(child_id);
INSERT OR IGNORE INTO quest_links(parent_id, child_id, kind)
  SELECT json_extract(value, '$'), quest_id, 'spawn' FROM quest_facts
  WHERE key = 'intake.parent' AND json_extract(value, '$') IN (SELECT id FROM quests);
DELETE FROM quest_facts WHERE key = 'intake.parent';
CREATE TABLE quest_labels (
  quest_id TEXT NOT NULL REFERENCES quests(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (quest_id, key)
);
CREATE INDEX quest_labels_key_value ON quest_labels(key, value);
CREATE TABLE step_state (
  quest_id TEXT NOT NULL REFERENCES quests(id),
  step_id TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  loops INTEGER NOT NULL DEFAULT 0,
  waiting_since INTEGER,
  paused_until INTEGER,
  session_id TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (quest_id, step_id)
);
CREATE INDEX step_state_paused ON step_state(paused_until) WHERE paused_until IS NOT NULL;
CREATE TABLE step_outputs (
  quest_id TEXT NOT NULL REFERENCES quests(id),
  step_id TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (quest_id, step_id, attempt)
);
`,
  { run: moveControlFacts },
  { run: moveOutputFacts },
  {
    foreignKeys: false,
    sql: `
CREATE TABLE quests_v2 (
  id TEXT PRIMARY KEY, repo_id TEXT REFERENCES repos(id),
  title TEXT NOT NULL, prompt TEXT NOT NULL, slug TEXT, branch TEXT, worktree TEXT,
  stage TEXT NOT NULL DEFAULT 'queued',
  activity TEXT NOT NULL DEFAULT 'idle',
  terminated INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0,
  needs_human INTEGER NOT NULL DEFAULT 0, needs_human_reason TEXT,
  session_id TEXT, fix_loops INTEGER NOT NULL DEFAULT 0, pushed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, started_at INTEGER, updated_at INTEGER NOT NULL,
  wait_since INTEGER,
  pipeline TEXT NOT NULL DEFAULT 'code-quest'
);
INSERT INTO quests_v2(${QUEST_COLUMNS}) SELECT ${QUEST_COLUMNS} FROM quests;
DROP TABLE quests;
ALTER TABLE quests_v2 RENAME TO quests;
${cdcTrigger("quests", "insert", "id")}
${cdcTrigger("quests", "update", "id")}
`,
  },
  `
${cdcTrigger("step_state", "insert", "quest_id")}
${cdcTrigger("step_state", "update", "quest_id")}
${cdcTrigger("step_outputs", "insert", "quest_id")}
${cdcTrigger("step_outputs", "update", "quest_id")}
${cdcTrigger("quest_links", "insert", "parent_id")}
`,
  `
ALTER TABLE step_state ADD COLUMN state TEXT NOT NULL DEFAULT 'pending';
CREATE TABLE step_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quest_id TEXT NOT NULL REFERENCES quests(id),
  step_id TEXT NOT NULL,
  "from" TEXT NOT NULL,
  "to" TEXT NOT NULL,
  event TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX step_transitions_quest ON step_transitions(quest_id, id);
INSERT INTO step_state(quest_id, step_id, state)
  SELECT quest_id, step_id, CASE status
    WHEN 'running' THEN 'running'
    WHEN 'success' THEN CASE WHEN detail LIKE 'skipped:%' THEN 'skipped' ELSE 'succeeded' END
    WHEN 'fail' THEN 'failed'
    WHEN 'changes' THEN 'failed'
    WHEN 'timeout' THEN 'failed'
    WHEN 'wait' THEN 'waiting'
    WHEN 'halted' THEN 'needs_human'
    ELSE 'pending' END
  FROM quest_steps WHERE true
  ON CONFLICT(quest_id, step_id) DO UPDATE SET state = excluded.state;
UPDATE step_state SET state = 'retry_wait'
  WHERE state = 'pending' AND EXISTS (
    SELECT 1 FROM step_state q WHERE q.quest_id = step_state.quest_id AND q.step_id = '@quest'
      AND json_extract(q.data_json, '$.pause.reason') = 'retry' AND json_extract(q.data_json, '$.pause.step') = step_state.step_id);
UPDATE step_state SET state = 'paused'
  WHERE state = 'pending' AND EXISTS (
    SELECT 1 FROM step_state q WHERE q.quest_id = step_state.quest_id AND q.step_id = '@quest'
      AND json_extract(q.data_json, '$.pause.reason') IN ('quota', 'manual') AND json_extract(q.data_json, '$.pause.step') = step_state.step_id);
UPDATE step_state SET data_json = json_set(json_remove(data_json, '$.loops.changes'), '$.loops.revise', json_extract(data_json, '$.loops.changes'))
  WHERE json_extract(data_json, '$.loops.changes') IS NOT NULL;
`,
];
