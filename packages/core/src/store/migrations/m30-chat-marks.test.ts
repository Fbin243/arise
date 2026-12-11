import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { CHATS_SQL } from "./m29-chats.js";
import { CHAT_MARKS_SQL } from "./m30-chat-marks.js";

test("the chat marks migration keeps existing chats unpinned and in work", () => {
  const db = new Database(":memory:");
  try {
    db.run(CHATS_SQL);
    db.run("INSERT INTO chats (id, agent, title, created_at, updated_at) VALUES ('c1', 'arise', 'hi', 1, 1)");
    db.run(CHAT_MARKS_SQL);
    expect(db.query("SELECT id, pinned_at, done_at FROM chats").all()).toEqual([{ id: "c1", pinned_at: null, done_at: null }]);
  } finally {
    db.close();
  }
});
