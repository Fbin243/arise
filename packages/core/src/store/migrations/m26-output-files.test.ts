import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { OUTPUT_FILES_SQL } from "./m26-output-files.js";

test("adds nullable metadata to existing steps without changing their detail", () => {
  const db = new Database(":memory:");
  try {
    db.run("CREATE TABLE quest_steps (detail TEXT)");
    db.run("INSERT INTO quest_steps VALUES ('existing')");
    db.exec(OUTPUT_FILES_SQL);
    expect(db.query("SELECT * FROM quest_steps").get()).toEqual({ detail: "existing", output_file: null, output_chars: null });
  } finally {
    db.close();
  }
});
