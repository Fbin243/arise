import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS } from "../migrations.js";
import { Store } from "./index.js";

const LEGACY_MIGRATIONS = 15;

function legacyDb(): string {
  const file = join(mkdtempSync(join(tmpdir(), "arise-store-")), "arise.db");
  const raw = new Database(file, { strict: true });
  raw.run("PRAGMA foreign_keys = ON");
  raw.run("CREATE TABLE _migrations (idx INTEGER PRIMARY KEY)");
  MIGRATIONS.slice(0, LEGACY_MIGRATIONS).forEach((m, idx) => {
    if (typeof m !== "string") throw new Error("legacy migrations are plain sql");
    raw.run(m);
    raw.run(`INSERT INTO _migrations(idx) VALUES (${String(idx)})`);
  });
  raw.run("INSERT INTO repos(id, path, name, created_at) VALUES ('r1', '/r', 'r', 1)");
  for (const id of ["q1", "q2"]) {
    raw.run(`INSERT INTO quests(id, repo_id, title, prompt, created_at, updated_at) VALUES ('${id}', 'r1', 't', 'p', 1, 1)`);
  }
  raw.run("INSERT INTO quest_steps(quest_id, step_id, status, attempts, updated_at) VALUES ('q1', 'pr', 'success', 2, 1)");
  const steps: [string, string, string | null][] = [
    ["build", "pending", null],
    ["check", "changes", "more"],
    ["gate", "wait", null],
    ["tell", "success", "skipped: nothing to redo"],
    ["plan", "halted", "awaiting"],
    ["job", "running", null],
    ["slow", "timeout", "late"],
    ["bad", "fail", "red"],
  ];
  for (const [id, status, detail] of steps) {
    raw.prepare("INSERT INTO quest_steps(quest_id, step_id, status, detail, updated_at) VALUES ('q1', ?, ?, ?, 1)").run(id, status, detail);
  }
  const facts: [string, string, unknown][] = [
    ["q1", "retry.build", 2],
    ["q1", "resume.build", 1],
    ["q1", "quota.build", 3],
    ["q1", "loops.check.fail", 2],
    ["q1", "loops.check.changes", 1],
    ["q1", "wait.ci.since", 500],
    ["q1", "wait.ci.handled", ["e1", "e2"]],
    ["q1", "session.plan", "sess-1"],
    ["q1", "pause", { reason: "quota", step: "build", detail: "d", until: 900, at: 1 }],
    ["q1", "hint", { status: "pr_open", lane: "waiting" }],
    ["q1", "rerun", true],
    ["q1", "remind.blocked", 77],
    ["q1", "remind.review", 78],
    ["q1", "alert.stuck.build", 79],
    ["q1", "plan.text", "the plan"],
    ["q1", "pr.number", 7],
    ["q1", "pr.repo", "o/r"],
    ["q1", "jira.key", "T-1"],
    ["q2", "intake.parent", "q1"],
  ];
  for (const [quest, key, value] of facts) {
    raw.prepare("INSERT INTO quest_facts(quest_id, key, value, updated_at) VALUES (?,?,?,1)").run(quest, key, JSON.stringify(value));
  }
  raw.close();
  return file;
}

describe("migrations", () => {
  it("derives the step state from the legacy status and the pause", () => {
    const store = new Store(legacyDb(), { outputKeys: [] });
    const states = Object.fromEntries(store.stepState.states("q1"));
    expect(states).toEqual({
      bad: "failed",
      build: "paused",
      check: "failed",
      ci: "pending",
      gate: "waiting",
      job: "running",
      plan: "needs_human",
      pr: "succeeded",
      review: "pending",
      slow: "failed",
      tell: "skipped",
    });
    expect(store.transitions.list("q1")).toEqual([]);
  });

  it("moves control facts, outputs and links out of quest_facts", () => {
    const file = legacyDb();
    const store = new Store(file, { outputKeys: ["plan.text", "pr.number", "pr.repo"] });
    const s = store.stepState;
    expect(s.counter("q1", "build", "retry")).toBe(2);
    expect(s.counter("q1", "build", "resume")).toBe(1);
    expect(s.counter("q1", "build", "quota")).toBe(3);
    expect(s.loopCounts("q1", "check")).toEqual({ fail: 2, revise: 1 });
    expect(s.get("q1", "check")?.loops).toBe(3);
    expect(s.waitingSince("q1", "ci")).toBe(500);
    expect(s.handled("q1", "ci")).toEqual(["e1", "e2"]);
    expect(s.session("q1", "plan")).toBe("sess-1");
    expect(s.pause("q1")).toMatchObject({ reason: "quota", until: 900 });
    expect(s.get("q1", "@quest")?.pausedUntil).toBe(900);
    expect(s.hint("q1")).toEqual({ status: "pr_open", lane: "waiting" });
    expect(s.rerun("q1")).toBe(true);
    expect(s.mark("q1", "@quest", "remind.blocked")).toBe(77);
    expect(s.mark("q1", "review", "remind")).toBe(78);
    expect(s.mark("q1", "build", "alert.stuck")).toBe(79);
    expect(store.facts.all("q1")).toEqual({ "jira.key": "T-1", "plan.text": "the plan", "pr.number": 7, "pr.repo": "o/r" });
    expect(store.outputs.all("q1")).toEqual({ plan: { text: "the plan" }, pr: { number: 7, repo: "o/r" } });
    expect(store.outputs.field("q1", "pr", "number")).toBe(7);
    expect(store.links.children("q1")).toEqual(["q2"]);
    expect(store.links.parents("q2", "spawn")).toEqual(["q1"]);
    store.close();
    const raw = new Database(file, { strict: true });
    const keys = raw
      .query<{ key: string }, []>("SELECT key FROM quest_facts ORDER BY key")
      .all()
      .map((r) => r.key);
    expect(keys).toEqual(["jira.key"]);
    raw.close();
  });

  it("rebuilds quests with a nullable repo and keeps foreign keys and triggers", () => {
    const file = legacyDb();
    const store = new Store(file);
    store.quests.insert({ id: "q3", repoId: null, title: "t", prompt: "p", branch: "b", pipeline: "p", at: 5 });
    expect(store.quests.must("q3").repo_id).toBeNull();
    expect(() => store.repos.must(store.quests.must("q3").repo_id)).toThrow("no repository");
    expect(store.quests.must("q1").repo_id).toBe("r1");
    expect(store.changes.since(0).some((c) => c.entity === "quests" && c.entity_id === "q3")).toBe(true);
    store.close();
    const raw = new Database(file, { strict: true });
    raw.run("PRAGMA foreign_keys = ON");
    expect(raw.query("PRAGMA foreign_key_check").all()).toEqual([]);
    const fk = raw.query<{ table: string }, []>("PRAGMA foreign_key_list(quest_steps)").all();
    expect(fk.map((r) => r.table)).toContain("quests");
    expect(() => raw.run("INSERT INTO quest_steps(quest_id, step_id, updated_at) VALUES ('nope', 's', 1)")).toThrow();
    raw.close();
  });

  it("is idempotent across reopen", () => {
    const file = legacyDb();
    new Store(file).close();
    const again = new Store(file);
    expect(
      again.quests
        .all()
        .map((q) => q.id)
        .sort(),
    ).toEqual(["q1", "q2"]);
    again.close();
  });
});

describe("unit of work", () => {
  it("rolls back every write when the callback throws", () => {
    const store = new Store();
    const repo = store.repos.add("/r", "r");
    expect(() =>
      store.withTx(() => {
        store.quests.insert({ id: "q1", repoId: repo, title: "t", prompt: "p", branch: "b", pipeline: "p", at: 1 });
        store.questEvents.add("q1", "queued", "t");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.quests.get("q1")).toBeUndefined();
    expect(store.questEvents.list("q1")).toEqual([]);
  });

  it("commits nested transactions together", () => {
    const store = new Store();
    const repo = store.repos.add("/r", "r");
    store.withTx(() => {
      store.quests.insert({ id: "q1", repoId: repo, title: "t", prompt: "p", branch: "b", pipeline: "p", at: 1 });
      store.withTx(() => store.questEvents.add("q1", "queued", "t"));
    });
    expect(store.questEvents.list("q1")).toHaveLength(1);
  });
});

describe("facts", () => {
  function seeded(outputKeys: string[] = []) {
    const store = new Store(":memory:", { outputKeys });
    const repo = store.repos.add("/r", "r");
    store.quests.insert({ id: "q1", repoId: repo, title: "t", prompt: "p", branch: "b", pipeline: "p", at: 1 });
    return store;
  }

  it("refuses reserved control keys", () => {
    const store = seeded();
    for (const key of [
      "pause",
      "hint",
      "rerun",
      "retry.build",
      "resume.a",
      "quota.a",
      "loops.a.fail",
      "wait.a.since",
      "session.plan",
      "remind.a",
      "alert.stuck.a",
    ]) {
      expect(() => store.facts.set("q1", key, 1)).toThrow("reserved");
    }
    store.facts.set("q1", "pauses", 1);
    expect(store.facts.get("q1", "pauses")).toBe(1);
  });

  it("routes bound output keys to step_outputs and keeps them readable as facts", () => {
    const store = seeded(["plan.text"]);
    store.facts.set("q1", "plan.text", "v1");
    store.facts.set("q1", "plan.state", "approval");
    expect(store.facts.get("q1", "plan.text")).toBe("v1");
    expect(store.outputs.all("q1")).toEqual({ plan: { text: "v1" } });
    expect(store.facts.all("q1")).toEqual({ "plan.state": "approval", "plan.text": "v1" });
    store.steps.set("q1", "plan", "running");
    store.facts.set("q1", "plan.text", "v2");
    expect(store.facts.get("q1", "plan.text")).toBe("v2");
    store.facts.remove("q1", "plan.text");
    expect(store.facts.get("q1", "plan.text")).toBeUndefined();
    expect(store.facts.all("q1")).toEqual({ "plan.state": "approval" });
  });
});

describe("step state", () => {
  function seeded() {
    const store = new Store();
    const repo = store.repos.add("/r", "r");
    store.quests.insert({ id: "q1", repoId: repo, title: "t", prompt: "p", branch: "b", pipeline: "p", at: 1 });
    return store;
  }

  it("counts loops per outcome and keeps the total in the column", () => {
    const s = seeded().stepState;
    expect(s.bumpLoop("q1", "check", "fail")).toBe(1);
    expect(s.bumpLoop("q1", "check", "fail")).toBe(2);
    expect(s.bumpLoop("q1", "check", "timeout")).toBe(1);
    expect(s.loopCount("q1", "check", "fail")).toBe(2);
    expect(s.get("q1", "check")?.loops).toBe(3);
  });

  it("clears counters without touching sessions or loops", () => {
    const s = seeded().stepState;
    s.setCounter("q1", "build", "retry", 2);
    s.setCounter("q1", "build", "resume", 1);
    s.setCounter("q1", "build", "quota", 1);
    s.setSession("q1", "build", "sess");
    s.bumpLoop("q1", "build", "fail");
    s.clearAllCounters("q1");
    expect(["retry", "resume", "quota"].map((k) => s.counter("q1", "build", k as "retry"))).toEqual([0, 0, 0]);
    expect(s.session("q1", "build")).toBe("sess");
    expect(s.loopCount("q1", "build", "fail")).toBe(1);
    s.clearSessions("q1");
    expect(s.session("q1", "build")).toBeUndefined();
  });

  it("lists paused quests and clears the pause", () => {
    const store = seeded();
    const s = store.stepState;
    expect(s.pausedQuests()).toEqual([]);
    s.setPause("q1", { reason: "retry", step: "build", detail: "", until: 5, at: 1 });
    s.setHint("q1", { status: "x", lane: "waiting" });
    expect(s.pausedQuests()).toEqual([{ questId: "q1", pause: { reason: "retry", step: "build", detail: "", until: 5, at: 1 } }]);
    s.clearPause("q1");
    expect(s.pausedQuests()).toEqual([]);
    expect(s.hint("q1")).toEqual({ status: "x", lane: "waiting" });
    s.setHint("q1", null);
    expect(s.hint("q1")).toBeUndefined();
  });
});

describe("links and labels", () => {
  it("stores links by kind and labels by key and value", () => {
    const store = new Store();
    const repo = store.repos.add("/r", "r");
    for (const id of ["a", "b", "c"]) store.quests.insert({ id, repoId: repo, title: id, prompt: id, branch: id, pipeline: "p", at: 1 });
    store.links.add("a", "b", "spawn");
    store.links.add("a", "c", "blocks");
    expect(store.links.children("a")).toEqual(["b", "c"]);
    expect(store.links.children("a", "blocks")).toEqual(["c"]);
    store.labels.set("a", "team", "core");
    store.labels.set("b", "team", "core");
    store.labels.set("c", "team", "ui");
    expect(store.labels.questsWith("team", "core")).toEqual(["a", "b"]);
    store.labels.set("a", "team", "ui");
    expect(store.labels.all("a")).toEqual({ team: "ui" });
    store.labels.remove("a", "team");
    expect(store.labels.all("a")).toEqual({});
  });
});
