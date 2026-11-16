import { describe, expect, it } from "vitest";
import { makeFakePorts, type FakeOptions } from "./fakes.js";
import { Lifecycle, displayOf } from "./lifecycle.js";
import { Pipeline } from "./pipeline.js";
import { parseConfig } from "./config.js";
import { Store } from "./store.js";

function setup(opts: FakeOptions = {}, yaml = "") {
  const store = new Store();
  const life = new Lifecycle(store);
  const fake = makeFakePorts(opts);
  const config = parseConfig(yaml);
  const pipeline = new Pipeline({ store, life, ports: fake.ports, config, stopFileExists: () => false });
  const repoId = store.addRepo("/tmp/repo", "repo");
  const questId = life.createQuest(repoId, "add a feature");
  return { store, life, fake, pipeline, questId };
}

describe("pipeline", () => {
  it("runs to pr_open then clears on green CI", async () => {
    const { store, fake, pipeline, questId } = setup();
    await pipeline.run(questId);
    expect(store.mustQuest(questId).stage).toBe("ci_wait");
    expect(fake.calls).toContain("vcs:openPr");
    fake.pr.ciState = "success";
    await pipeline.advance(questId);
    expect(displayOf(store, questId)).toBe("cleared");
    expect(fake.calls).toContain("vcs:merge");
    expect(store.costOfQuest(questId)).toBeGreaterThan(0);
  });

  it("verify failure triggers a fix loop then passes", async () => {
    const { store, fake, pipeline, questId } = setup({ verifyResults: [false, true] });
    await pipeline.run(questId);
    expect(fake.calls.filter((c) => c === "agent:igris").length).toBe(2);
    expect(store.mustQuest(questId).fix_loops).toBe(1);
  });

  it("exhausted fix loops sends quest to penalty zone", async () => {
    const { store, pipeline, questId } = setup({ verifyResults: [false, false, false, false, false] });
    await pipeline.run(questId);
    expect(displayOf(store, questId)).toBe("needs_input");
  });

  it("protected path blocks auto-merge", async () => {
    const { store, fake, pipeline, questId } = setup({ files: [{ path: ".github/ci.yml", additions: 1, deletions: 0 }] });
    await pipeline.run(questId);
    fake.pr.ciState = "success";
    await pipeline.advance(questId);
    expect(store.mustQuest(questId).needs_human).toBe(1);
    expect(fake.calls).not.toContain("vcs:merge");
  });

  it("CI failure nudges beru exactly once per sha", async () => {
    const { store, life, fake, pipeline, questId } = setup();
    await pipeline.run(questId);
    fake.pr.ciState = "failure";
    const snap = await fake.ports.vcs.getPr("", 1);
    life.recordPr(questId, snap);
    life.recordPr(questId, snap);
    expect(store.pendingMessages(questId, "beru").length).toBe(1);
    await pipeline.advance(questId);
    expect(fake.calls).toContain("agent:beru");
  });

  it("rebase conflict goes to penalty zone", async () => {
    const { store, pipeline, questId } = setup({ rebaseConflict: true });
    await pipeline.run(questId);
    expect(store.mustQuest(questId).needs_human).toBe(1);
  });

  it("stop file halts at next guard", async () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const fake = makeFakePorts();
    const pipeline = new Pipeline({ store, life, ports: fake.ports, config: parseConfig(""), stopFileExists: () => true });
    const q = life.createQuest(store.addRepo("/r", "r"), "x");
    await pipeline.run(q);
    expect(store.mustQuest(q).needs_human).toBe(1);
  });

  it("change_log is populated by triggers; renaming skipped after push", async () => {
    const { store, life, pipeline, questId } = setup();
    expect(life.rename(questId, "Add A Feature!")).toBe(true);
    expect(store.mustQuest(questId).branch).toBe("arise/add-a-feature");
    await pipeline.run(questId);
    expect(store.changesSince(0).length).toBeGreaterThan(0);
    expect(life.rename(questId, "other")).toBe(false);
  });
});

import { Dispatcher } from "./dispatcher.js";

describe("dispatcher", () => {
  it("limits concurrency and recovers parked quests", async () => {
    const store = new Store();
    const life = new Lifecycle(store);
    const fake = makeFakePorts();
    const pipeline = new Pipeline({ store, life, ports: fake.ports, config: parseConfig(""), stopFileExists: () => false });
    const d = new Dispatcher(store, life, pipeline, fake.ports, 2);
    const repo = store.addRepo("/r", "r");
    const ids = [d.quest(repo, "a"), d.quest(repo, "b"), d.quest(repo, "c")];
    await d.idle();
    ids.forEach((id) => expect(store.mustQuest(id).stage).toBe("ci_wait"));
    store.db.prepare("UPDATE quests SET stage='implementing' WHERE id=?").run(ids[0]);
    store.db.prepare("DELETE FROM prs WHERE quest_id=?").run(ids[0]);
    await d.recover();
    expect(store.mustQuest(ids[0]!).needs_human).toBe(1);
  });
});
