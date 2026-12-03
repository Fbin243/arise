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

test("the last migration adds durable jobs, subscriptions and trigger tables", () => {
  const { file, raw } = dbBeforeLast();
  raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('r1', '/r', 'proj', 1)");
  raw.run("INSERT INTO quests(id, repo_id, title, prompt, created_at, updated_at) VALUES ('q1', 'r1', 't', 'p', 1, 1)");
  raw.close();
  const store = new Store(file);
  const id = store.jobs.enqueue({ kind: "quest.run", payload: { questId: "q1" }, runAt: 1 });
  expect(id).toBeDefined();
  expect(store.subscriptions.matching("custom.a")).toEqual([]);
  expect(store.triggers.list()).toEqual([]);
  expect(store.semaphores.held("global", 1)).toBe(0);
  store.close();
});

test("the trigger max-wait column is added to existing trigger rows", () => {
  const { file, raw } = dbBeforeLast();
  raw.run("INSERT INTO triggers(id, source, when_json, then_json, debounce_ms) VALUES ('t', 'yaml', '[]', '{}', 5)");
  raw.close();
  const store = new Store(file);
  expect(store.triggers.get("t")).toMatchObject({ debounceMs: 5, maxWaitMs: null });
  store.close();
});

test("neutral quest columns and renamed timeline events survive later migrations", () => {
  const store = new Store();
  const repoId = store.repos.add("/r", "proj");
  const id = store.id();
  store.quests.insert({ id, repoId, title: "t", prompt: "p", pipeline: "p", at: 1 });
  store.quests.patch(id, { ref: "arise/x", workdir: "/wt", published: 1 });
  expect(store.quests.must(id)).toMatchObject({ ref: "arise/x", workdir: "/wt", published: 1 });
  store.close();
});

test("upgrading an existing store records deletions for the owning quest only when a fact is removed", () => {
  const { file, raw } = dbBeforeLast();
  raw.run("INSERT INTO quests(id, title, prompt, created_at, updated_at) VALUES ('q1', 't', 'p', 1, 1)");
  raw.run(`INSERT INTO quest_facts(quest_id, key, value, updated_at) VALUES ('q1', 'ticket', '"T-1"', 1)`);
  raw.close();
  const store = new Store(file);
  const mark = store.changes.latest();
  store.facts.remove("q1", "ticket");
  store.facts.remove("q1", "ticket");
  expect(store.changes.since(mark)).toEqual([expect.objectContaining({ entity: "quest_facts", entity_id: "q1", op: "delete" })]);
  expect(store.facts.get("q1", "ticket")).toBeUndefined();
  store.close();
});
