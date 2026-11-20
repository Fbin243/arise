import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS } from "./migrations.js";
import { Store } from "./store/index.js";

function dbBeforeLast(): { file: string; raw: Database } {
  const file = join(mkdtempSync(join(tmpdir(), "arise-mig-")), "arise.db");
  const raw = new Database(file, { strict: true });
  raw.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
  MIGRATIONS.slice(0, -1).forEach((m, idx) => {
    if (typeof m === "string") raw.run(m);
    else if ("run" in m) m.run(raw);
    else raw.run(m.sql);
    raw.run(`INSERT INTO _migrations(idx) VALUES (${String(idx)})`);
  });
  return { file, raw };
}

test("the last migration renames git-shaped quest columns to neutral names", () => {
  const { file, raw } = dbBeforeLast();
  raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('r1', '/r', 'proj', 1)");
  raw.run(
    "INSERT INTO quests(id, repo_id, title, prompt, branch, worktree, pushed, created_at, updated_at) VALUES ('q1', 'r1', 't', 'p', 'arise/x', '/wt', 1, 1, 1)",
  );
  raw.close();
  const store = new Store(file);
  expect(store.quests.must("q1")).toMatchObject({ ref: "arise/x", workdir: "/wt", published: 1 });
  store.close();
});

test("the last migration renames game-themed timeline events and labels existing repo quests", () => {
  const { file, raw } = dbBeforeLast();
  raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('r1', '/r', 'proj', 1)");
  raw.run("INSERT INTO quests(id, repo_id, title, prompt, created_at, updated_at) VALUES ('q1', 'r1', 't', 'p', 1, 1)");
  raw.run("INSERT INTO quests(id, repo_id, title, prompt, created_at, updated_at) VALUES ('q2', NULL, 't', 'p', 1, 1)");
  for (const [i, kind] of ["penalty_zone", "re_arise", "cleared", "worktree_switched", "stage"].entries()) {
    raw.run(`INSERT INTO quest_events(id, quest_id, kind, detail, ts) VALUES ('e${String(i)}', 'q1', '${kind}', 'd', ${String(i)})`);
  }
  raw.close();
  const store = new Store(file);
  expect(store.questEvents.list("q1").map((e) => e.kind)).toEqual([
    "quest.blocked",
    "quest.restarted",
    "quest.completed",
    "workdir_switched",
    "stage",
  ]);
  expect(store.labels.all("q1")).toEqual({ repo: "proj" });
  expect(store.labels.all("q2")).toEqual({});
  store.close();
});
