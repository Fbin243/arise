import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { EVENT_KEY_LABEL_SQL } from "./m28-event-key-label.js";

test("the key label migration preserves existing event keys", () => {
  const db = new Database(":memory:");
  try {
    db.run("CREATE TABLE events (key TEXT)");
    db.run("INSERT INTO events (key) VALUES ('existing')");
    db.run(EVENT_KEY_LABEL_SQL);
    expect(db.query("SELECT key, key_label FROM events").all()).toEqual([{ key: "existing", key_label: null }]);
  } finally {
    db.close();
  }
});
