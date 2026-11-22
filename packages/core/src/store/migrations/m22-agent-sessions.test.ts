import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { migrate } from "../migrate.js";
import { AGENT_SESSIONS_SQL } from "./m22-agent-sessions.js";

test("agent sessions migration only adds a table", () => {
  expect(AGENT_SESSIONS_SQL).toContain("CREATE TABLE agent_sessions");
  expect(AGENT_SESSIONS_SQL).not.toContain("DROP");
});

test("a migrated database has the agent sessions table", () => {
  const db = new Database(":memory:");
  migrate(db);
  const row = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name = 'agent_sessions'").get();
  expect(row?.name).toBe("agent_sessions");
});
