export const AGENT_SESSIONS_SQL = `
CREATE TABLE agent_sessions (
  session_id TEXT PRIMARY KEY,
  runtime TEXT NOT NULL,
  quest_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX agent_sessions_quest ON agent_sessions(quest_id);
`;
