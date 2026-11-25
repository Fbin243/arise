import { describe, expect, it } from "bun:test";
import { Lifecycle, REPO_LABEL, displayOf, factsOf, titleOf } from "./lifecycle.js";
import { Store } from "./store/index.js";

describe("lifecycle.rename", () => {
  it("records a clean slug until the quest has a working directory", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const repo = store.repos.add("/tmp/repo", "repo");
    const a = life.createQuest(repo, "do it", "p");
    const b = life.createQuest(repo, "do it again", "p");
    expect(life.rename(a, "Fix Ticket API")).toBe(true);
    expect(life.rename(b, "Fix Ticket API")).toBe(true);
    expect(store.quests.must(a).slug).toBe("fix-ticket-api");
    expect(store.quests.must(b).slug).toBe("fix-ticket-api");
    life.setWorkspace(a, "/wt/a", { ref: "arise/a" });
    expect(life.rename(a, "Other")).toBe(false);
    expect(life.rename(b, "!!!")).toBe(false);
    expect(store.quests.must(a).slug).toBe("fix-ticket-api");
  });
});

describe("lifecycle.switchWorkdir", () => {
  it("repoints the quest, clears sessions and records an event", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const id = life.createQuest(store.repos.add("/tmp/repo", "repo"), "do it", "p");
    life.setWorkspace(id, "/wt/old", { sessionId: "s1" });
    store.stepState.setSession(id, "plan", "p1");
    store.facts.set(id, "pr.number", 4);
    life.switchWorkdir(id, "/wt/new", "arise/other");
    const q = store.quests.must(id);
    expect(q).toMatchObject({ workdir: "/wt/new", ref: "arise/other", session_id: null });
    expect(store.facts.all(id)).toEqual({ "pr.number": 4 });
    expect(store.questEvents.list(id).at(-1)).toMatchObject({ kind: "workdir_switched", detail: "/wt/old -> /wt/new" });
  });

  it("records none as the old directory for a quest that never started", () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const id = life.createQuest(store.repos.add("/tmp/repo", "repo"), "do it", "p");
    life.switchWorkdir(id, "/wt/new", "arise/other");
    expect(store.questEvents.list(id).at(-1)?.detail).toBe("none -> /wt/new");
  });
});

describe("titleOf", () => {
  it("uses a short first non-empty line", () => {
    expect(titleOf("\n  Fix login  \nmore detail")).toBe("Fix login");
    expect(titleOf("word ".repeat(40)).length).toBeLessThanOrEqual(72);
  });
});

function rig() {
  const store = new Store();
  const life = new Lifecycle(store);
  const repo = store.repos.add("/tmp/proj", "proj");
  return { store, life, repo };
}

describe("lifecycle.createQuest", () => {
  it("labels repo quests with the repo name and keeps caller labels", () => {
    const { store, life, repo } = rig();
    const id = life.createQuest(repo, "do it", "p", { labels: { team: "support" }, facts: { ticket: "T-1" } });
    expect(store.labels.all(id)).toEqual({ [REPO_LABEL]: "proj", team: "support" });
    expect(store.facts.all(id)).toEqual({ ticket: "T-1" });
    expect(store.quests.must(id)).toMatchObject({ repo_id: repo, ref: null, workdir: null });
  });

  it("creates quests without a repo and links a parent", () => {
    const { store, life } = rig();
    const parent = life.createQuest(null, "parent", "p");
    const child = life.createQuest(null, "child", "p", { parent, labels: { team: "x" } });
    expect(store.quests.must(child).repo_id).toBeNull();
    expect(store.labels.all(child)).toEqual({ team: "x" });
    expect(store.links.children(parent)).toEqual([child]);
    expect(store.questEvents.list(child)[0]?.kind).toBe("queued");
  });
});

describe("lifecycle neutral events", () => {
  it("records blocked, restarted and completed with namespaced kinds", () => {
    const { store, life, repo } = rig();
    const id = life.createQuest(repo, "do it", "p");
    life.needsHuman(id, "stuck");
    expect(store.quests.must(id)).toMatchObject({ needs_human: 1, needs_human_reason: "stuck", activity: "blocked" });
    life.resolveHuman(id);
    life.complete(id);
    const kinds = store.questEvents.list(id).map((e) => e.kind);
    expect(kinds).toEqual(["queued", "quest.blocked", "quest.restarted", "quest.completed"]);
    expect(store.quests.must(id)).toMatchObject({ completed: 1, stage: "done", activity: "exited" });
  });

  it("publishes the pipeline and labels on the quest.completed event", () => {
    const { store, life, repo } = rig();
    const id = life.createQuest(repo, "do it", "research", { labels: { team: "support" } });
    life.complete(id);
    const event = store.events.recent(10).find((e) => e.name === "quest.completed");
    expect(event?.payload).toEqual({ quest: id, pipeline: "research", labels: { [REPO_LABEL]: "proj", team: "support" } });
  });

  it("terminates a quest and cancels its running steps", () => {
    const { store, life, repo } = rig();
    const id = life.createQuest(repo, "do it", "p");
    life.machine.step(id, "a", { type: "ready" });
    life.machine.step(id, "a", { type: "start" });
    life.terminate(id, "stopped");
    expect(life.machine.state(id, "a")).toBe("cancelled");
    expect(store.quests.must(id)).toMatchObject({ terminated: 1, stage: "failed" });
  });
});

describe("lifecycle state helpers", () => {
  it("tracks stage, activity, session, publish flag, fix loops and the wait clock", () => {
    const { store, life, repo } = rig();
    const id = life.createQuest(repo, "do it", "p");
    life.setStage(id, "build");
    expect(store.quests.must(id).started_at).not.toBeNull();
    life.setActivity(id, "active");
    life.setSession(id, "s1");
    life.markPublished(id);
    expect(life.bumpFixLoop(id)).toBe(1);
    expect(life.bumpFixLoop(id)).toBe(2);
    life.pauseClock(id);
    expect(store.quests.must(id)).toMatchObject({
      stage: "build",
      activity: "waiting_input",
      session_id: "s1",
      published: 1,
      fix_loops: 2,
    });
    const before = store.quests.must(id).started_at ?? 0;
    store.quests.patch(id, { wait_since: Date.now() - 5000 });
    life.resumeClock(id);
    expect(store.quests.must(id)).toMatchObject({ wait_since: null, activity: "idle" });
    expect(store.quests.must(id).started_at ?? 0).toBeGreaterThanOrEqual(before + 4000);
  });

  it("switches repository, adds the repo label and drops sessions", () => {
    const { store, life, repo } = rig();
    const other = store.repos.add("/tmp/other", "other");
    const id = life.createQuest(repo, "do it", "p");
    life.setWorkspace(id, "/wt/a", { ref: "arise/a", sessionId: "s1" });
    life.switchRepo(id, other, { dir: "/wt/b", ref: "arise/b" });
    expect(store.quests.must(id)).toMatchObject({ repo_id: other, workdir: "/wt/b", ref: "arise/b", session_id: null });
    expect(store.labels.all(id)).toEqual({ repo: "other" });
  });

  it("records costs and derives display facts", () => {
    const { store, life, repo } = rig();
    const id = life.createQuest(repo, "do it", "p");
    life.recordCost(id, { agent: "worker", usd: 0.5, tokens: 10, model: "m", step: "s", sessionId: "x" });
    life.recordCost(id, { agent: "worker", usd: 0.25, tokens: 5 });
    expect(store.costs.ofQuest(id)).toBeCloseTo(0.75);
    const q = store.quests.must(id);
    expect(factsOf(q, { status: "ci", lane: "waiting" }).hint).toEqual({ status: "ci", lane: "waiting" });
    expect(factsOf(q, undefined, undefined, { reason: "retry", step: "a", until: null, detail: "" }).pause).toBe("retry");
    expect(displayOf(store, id).lane).toBe("working");
  });
});
