export const WAIT_BINDINGS_SQL = `
CREATE TABLE wait_bindings (
  token TEXT PRIMARY KEY,
  quest_id TEXT NOT NULL REFERENCES quests(id),
  step_id TEXT NOT NULL,
  cursor INTEGER NOT NULL,
  watch_json TEXT NOT NULL,
  UNIQUE (quest_id, step_id)
);
ALTER TABLE triggers ADD COLUMN wait_token TEXT REFERENCES wait_bindings(token);
CREATE INDEX triggers_wait_token ON triggers(wait_token);
CREATE TABLE wait_candidates (
  token TEXT NOT NULL REFERENCES wait_bindings(token) ON DELETE CASCADE,
  trigger_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('success', 'fail')),
  PRIMARY KEY (token, trigger_id, event_id)
);
`;
