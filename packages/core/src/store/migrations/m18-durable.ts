export const DURABLE_SQL = `
ALTER TABLE events ADD COLUMN published_at INTEGER;
CREATE INDEX events_unpublished ON events(name, created_at) WHERE published_at IS NULL;

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  run_at INTEGER NOT NULL,
  lease_owner TEXT,
  lease_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT
);
CREATE UNIQUE INDEX jobs_dedupe ON jobs(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX jobs_due ON jobs(run_at, id);

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  quest_id TEXT NOT NULL REFERENCES quests(id),
  step_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  correlation_key TEXT,
  match_expr TEXT NOT NULL DEFAULT '{}',
  cursor INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX subscriptions_event ON subscriptions(event_name, correlation_key);
CREATE UNIQUE INDEX subscriptions_step_event ON subscriptions(quest_id, step_id, event_name, correlation_key);

CREATE TABLE triggers (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  when_json TEXT NOT NULL,
  if_expr TEXT,
  filter_script TEXT,
  dedupe_key TEXT,
  debounce_ms INTEGER,
  rate_limit TEXT,
  concurrency INTEGER,
  then_json TEXT NOT NULL
);
CREATE TABLE trigger_when (
  trigger_id TEXT NOT NULL REFERENCES triggers(id) ON DELETE CASCADE,
  event_name TEXT NOT NULL,
  PRIMARY KEY (event_name, trigger_id)
);
CREATE TABLE trigger_runs (
  trigger_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL,
  at INTEGER NOT NULL,
  UNIQUE (trigger_id, event_id),
  UNIQUE (trigger_id, dedupe_key)
);
CREATE INDEX trigger_runs_status ON trigger_runs(status, at);

CREATE TABLE semaphore_holds (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  holder TEXT NOT NULL,
  until INTEGER,
  UNIQUE (key, holder)
);
CREATE INDEX semaphore_holds_key ON semaphore_holds(key);
`;
