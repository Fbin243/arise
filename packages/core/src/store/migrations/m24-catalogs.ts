export const CATALOGS_SQL = `
CREATE TABLE catalogs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);
`;
