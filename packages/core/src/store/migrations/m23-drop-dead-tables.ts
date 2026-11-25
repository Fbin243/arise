export const DROP_DEAD_TABLES_SQL = `
DROP TABLE IF EXISTS prs;
DROP TABLE IF EXISTS verify_runs;
DROP TABLE IF EXISTS messages;
DELETE FROM change_log WHERE entity IN ('prs', 'verify_runs', 'messages');
`;
