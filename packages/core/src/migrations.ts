import { BASELINE, cdcTrigger } from "./store/migrations/baseline.js";
import { moveControlFacts } from "./store/migrations/m16-control-facts.js";
import { moveOutputFacts } from "./store/migrations/m17-output-facts.js";
import { DURABLE_SQL } from "./store/migrations/m18-durable.js";
import { JOBS_NEXT_SQL } from "./store/migrations/m19-jobs-next.js";
import type { Migration } from "./store/migrations/types.js";
import { AGENT_SESSIONS_SQL } from "./store/migrations/m22-agent-sessions.js";
import { WAIT_BINDINGS_SQL } from "./store/migrations/m21-wait-bindings.js";
import { DROP_DEAD_TABLES_SQL } from "./store/migrations/m23-drop-dead-tables.js";
import { CATALOGS_SQL } from "./store/migrations/m24-catalogs.js";
import { OUTPUT_SNAPSHOTS_SQL } from "./store/migrations/m25-output-snapshots.js";
import { OUTPUT_FILES_SQL } from "./store/migrations/m26-output-files.js";
import { EVENT_KEY_LABEL_SQL } from "./store/migrations/m28-event-key-label.js";
import { CONVERSATION_INDEX_SQL } from "./store/quest-events.js";
import { CHATS_SQL } from "./store/migrations/m29-chats.js";
import { CHAT_MARKS_SQL } from "./store/migrations/m30-chat-marks.js";

const QUEST_COLUMNS =
  "id, repo_id, title, prompt, slug, branch, worktree, stage, activity, terminated, completed, needs_human, needs_human_reason, session_id, fix_loops, pushed, created_at, started_at, updated_at, wait_since, pipeline";

export const MIGRATIONS: Migration[] = [
  ...BASELINE,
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
  `
ALTER TABLE quests RENAME COLUMN branch TO ref;
ALTER TABLE quests RENAME COLUMN worktree TO workdir;
ALTER TABLE quests RENAME COLUMN pushed TO published;
UPDATE quest_events SET kind = 'quest.blocked' WHERE kind = 'penalty_zone';
UPDATE quest_events SET kind = 'quest.restarted' WHERE kind = 're_arise';
UPDATE quest_events SET kind = 'quest.completed' WHERE kind = 'cleared';
UPDATE quest_events SET kind = 'workdir_switched' WHERE kind = 'worktree_switched';
INSERT OR IGNORE INTO quest_labels(quest_id, key, value)
  SELECT q.id, 'repo', r.name FROM quests q JOIN repos r ON r.id = q.repo_id;
`,
  DURABLE_SQL,
  JOBS_NEXT_SQL,
  "ALTER TABLE triggers ADD COLUMN max_wait_ms INTEGER;",
  WAIT_BINDINGS_SQL,
  AGENT_SESSIONS_SQL,
  DROP_DEAD_TABLES_SQL,
  CATALOGS_SQL,
  OUTPUT_SNAPSHOTS_SQL,
  OUTPUT_FILES_SQL,
  cdcTrigger("quest_facts", "delete", "quest_id"),
  EVENT_KEY_LABEL_SQL,
  CONVERSATION_INDEX_SQL,
  CHATS_SQL,
  CHAT_MARKS_SQL,
  "ALTER TABLE chat_messages ADD COLUMN files_json TEXT;",
];
