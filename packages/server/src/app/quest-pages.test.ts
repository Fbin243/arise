import { afterEach, expect, spyOn, test } from "bun:test";
import { Store } from "@arise/core";
import { questSummaries } from "./quest-pages.js";

const stores: Store[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function fixture() {
  const store = new Store();
  stores.push(store);
  for (let i = 0; i < 3000; i++) {
    store.quests.insert({
      id: `q-${String(i).padStart(4, "0")}`,
      repoId: null,
      title: `Quest ${i}`,
      prompt: "private",
      pipeline: "p",
      at: i,
    });
  }
  return store;
}

test("projects a bounded lifecycle summary without loading histories or private prompt data", () => {
  const store = fixture();
  const histories = [
    spyOn(store.quests, "all"),
    spyOn(store.steps, "list"),
    spyOn(store.facts, "all"),
    spyOn(store.costs, "ofQuest"),
    spyOn(store.labels, "all"),
  ];
  const hint = spyOn(store.stepState, "hint");
  const pause = spyOn(store.stepState, "pause");
  const result = questSummaries(store, { limit: 2 });
  expect(result).toMatchObject({ next: "q-0001", truncated: true });
  expect(result.items).toHaveLength(2);
  expect(result.items[0]).toEqual({
    id: "q-0000",
    repoId: null,
    title: "Quest 0",
    pipeline: "p",
    stage: "queued",
    activity: "idle",
    status: "idle",
    lane: "working",
    displayScope: "quest",
    displayComplete: false,
    needsHumanReason: null,
    createdAt: 0,
    startedAt: null,
    updatedAt: 0,
  });
  expect(histories.every((read) => read.mock.calls.length === 0)).toBe(true);
  expect(hint).toHaveBeenCalledTimes(2);
  expect(pause).toHaveBeenCalledTimes(2);
});

test("derives fresh lifecycle display and does no enrichment for nonmatching windows", () => {
  const store = fixture();
  store.quests.patch("q-0000", { completed: 1 });
  store.quests.patch("q-0001", { terminated: 1 });
  store.quests.patch("q-0002", { needs_human: 1, needs_human_reason: "input" });
  expect(questSummaries(store, { limit: 3 }).items.map((row) => [row.status, row.lane])).toEqual([
    ["done", "done"],
    ["terminated", "terminated"],
    ["needs_input", "needs_you"],
  ]);
  store.quests.patch("q-0000", { completed: 0, activity: "active" });
  expect(questSummaries(store, { limit: 1 }).items[0]?.status).toBe("working");
  const hint = spyOn(store.stepState, "hint");
  expect(questSummaries(store, { limit: 2, q: "no match" })).toEqual({
    items: [],
    next: "q-0001",
    truncated: true,
    examined: 3,
    scanLimit: 3,
    searchMode: "candidate-window",
  });
  expect(hint).not.toHaveBeenCalled();
});

test("lifecycle display uses live hints and pauses but explicitly leaves child display incomplete", () => {
  const store = fixture();
  store.stepState.setHint("q-0000", { status: "review_requested", lane: "needs_you" });
  store.stepState.setPause("q-0001", { reason: "retry" });
  store.stepState.setPause("q-0002", { reason: "manual" });
  store.steps.set("q-0000", "child", "wait");
  expect(questSummaries(store, { limit: 3 }).items.map((row) => [row.status, row.lane, row.displayComplete])).toEqual([
    ["review_requested", "needs_you", false],
    ["retrying", "waiting", false],
    ["paused", "waiting", false],
  ]);
  store.stepState.setHint("q-0000", null);
  store.stepState.clearPause("q-0001");
  expect(questSummaries(store, { limit: 2 }).items.map((row) => row.status)).toEqual(["idle", "idle"]);
});

test("literal search and exact repository filtering discover sparse matches beyond empty pages", () => {
  const store = fixture();
  const repo = store.repos.add("/isolated/project", "project");
  store.quests.patch("q-2999", { repo_id: repo, title: "Literal %_[] NEEDLE" });
  let after: string | undefined;
  const found: string[] = [];
  let pages = 0;
  do {
    const page = questSummaries(store, { limit: 200, q: "%_[] needle", repo, ...(after === undefined ? {} : { after }) });
    expect(page.examined).toBeLessThanOrEqual(201);
    expect(page.items.every((row) => row.repoId === repo)).toBe(true);
    found.push(...page.items.map((row) => row.id));
    after = page.next;
    pages++;
  } while (after !== undefined);
  expect(pages).toBe(15);
  expect(found).toEqual(["q-2999"]);
});
