import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { CHATS_SQL } from "./m29-chats.js";

test("the chats migration removes messages together with their chat", () => {
  const db = new Database(":memory:");
  try {
    db.run("PRAGMA foreign_keys = ON");
    db.run(CHATS_SQL);
    db.run("INSERT INTO chats (id, agent, title, created_at, updated_at) VALUES ('c1', 'arise', 'hi', 1, 1)");
    db.run("INSERT INTO chat_messages (chat_id, role, text, created_at) VALUES ('c1', 'user', 'hi', 1)");
    expect(db.query("SELECT origin, cost_usd FROM chats JOIN chat_messages ON chat_id = chats.id").all()).toEqual([
      { origin: "user", cost_usd: 0 },
    ]);
    db.run("DELETE FROM chats WHERE id = 'c1'");
    expect(db.query("SELECT COUNT(*) AS n FROM chat_messages").get()).toEqual({ n: 0 });
  } finally {
    db.close();
  }
});
