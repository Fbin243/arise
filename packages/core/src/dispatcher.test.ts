import { expect, test } from "bun:test";
import { Dispatcher } from "./dispatcher.js";
import { RunningLedger } from "./engine/running-ledger.js";
import { setup } from "./recovery/test-support.js";

const PIPELINE = "steps:\n  - { id: a, uses: agent, with: { agent: worker } }\n";
const LIMITS = "limits:\n  maxConcurrent: 5\n  byLabel:\n    team:\n      support: { maxConcurrent: 1 }\n";

function gate(t: ReturnType<typeof setup>) {
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  const base = t.runtime.runAgent.bind(t.runtime);
  let first = true;
  t.runtime.runAgent = async (a) => {
    if (!first) return base(a);
    first = false;
    await open;
    return base(a);
  };
  return release;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

test("quests without a repo run end to end in a scratch directory", async () => {
  const t = setup({ pipelineYaml: PIPELINE });
  await t.dispatcher.idle();
  t.fake.calls.length = 0;
  const id = t.dispatcher.quest(null, "no repo", "p");
  await t.dispatcher.idle();
  const q = t.store.quests.must(id);
  expect(q).toMatchObject({ repo_id: null, completed: 1, ref: null });
  expect(t.fake.scratch.created).toHaveLength(1);
  expect(t.fake.scratch.removed).toEqual(t.fake.scratch.created);
  expect(t.fake.calls).toEqual(["agent:worker"]);
});

test("a label limit holds back quests with the same label until a slot frees up", async () => {
  const t = setup({ pipelineYaml: PIPELINE, config: LIMITS });
  await t.dispatcher.idle();
  const release = gate(t);
  const a = t.dispatcher.quest(null, "one", "p", { labels: { team: "support" } });
  const b = t.dispatcher.quest(null, "two", "p", { labels: { team: "support" } });
  const c = t.dispatcher.quest(null, "three", "p", { labels: { team: "sales" } });
  await tick();
  expect(t.store.steps.list(b)).toEqual([]);
  expect(t.store.quests.must(c).completed).toBe(1);
  expect(t.store.quests.must(a).completed).toBe(0);
  release();
  await t.dispatcher.idle();
  expect(t.store.quests.must(a).completed).toBe(1);
  expect(t.store.quests.must(b).completed).toBe(1);
});

test("dispatchers sharing a ledger respect a label limit across scopes", async () => {
  const t = setup({ pipelineYaml: PIPELINE, config: LIMITS });
  await t.dispatcher.idle();
  const ledger = new RunningLedger();
  const one = new Dispatcher(t.store, t.life, t.pipeline, { maxConcurrent: 2, repoId: null, ledger });
  const two = new Dispatcher(t.store, t.life, t.pipeline, { maxConcurrent: 2, repoId: null, ledger });
  const release = gate(t);
  const a = one.quest(null, "one", "p", { labels: { team: "support" } });
  await tick();
  const b = two.quest(null, "two", "p", { labels: { team: "support" } });
  await tick();
  expect(t.store.steps.list(b)).toEqual([]);
  release();
  await one.idle();
  await two.idle();
  expect(t.store.quests.must(a).completed).toBe(1);
  expect(t.store.quests.must(b).completed).toBe(1);
});

test("a dispatcher scoped to repo-less quests recovers only those", async () => {
  const t = setup({ pipelineYaml: PIPELINE });
  await t.dispatcher.idle();
  const withRepo = t.dispatcher.quest(t.store.repos.add("/other", "other"), "has repo", "p");
  await t.dispatcher.idle();
  t.store.quests.patch(withRepo, { stage: "queued", completed: 0 });
  const bare = t.life.createQuest(null, "bare", "p");
  const scoped = new Dispatcher(t.store, t.life, t.pipeline, { maxConcurrent: 2, repoId: null });
  await scoped.recover();
  await scoped.idle();
  expect(t.store.quests.must(bare).completed).toBe(1);
  expect(t.store.quests.must(withRepo).completed).toBe(0);
});
