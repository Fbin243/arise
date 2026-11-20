import { describe, expect, it } from "bun:test";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "./index.js";

function rig() {
  const store = new Store();
  const questId = new Lifecycle(store).createQuest(store.repos.add("/repo", "repo"), "do it", "p");
  return { store, questId };
}

describe("TransitionsRepo", () => {
  it("appends rows in order and lists them per quest", () => {
    const { store, questId } = rig();
    store.transitions.add({ questId, stepId: "a", from: "pending", to: "ready", event: "ready", at: 1 });
    store.transitions.add({ questId, stepId: "a", from: "ready", to: "running", event: "start", at: 2 });
    const rows = store.transitions.list(questId);
    expect(rows.map((r) => [r.stepId, r.from, r.to, r.event, r.at])).toEqual([
      ["a", "pending", "ready", "ready", 1],
      ["a", "ready", "running", "start", 2],
    ]);
    expect(rows[0]?.id).toBeLessThan(rows[1]?.id ?? 0);
  });

  it("keeps quests apart", () => {
    const { store, questId } = rig();
    store.transitions.add({ questId, stepId: "a", from: "pending", to: "ready", event: "ready", at: 1 });
    expect(store.transitions.list("other")).toEqual([]);
  });
});

describe("step state column", () => {
  it("defaults to pending, reads back and skips the quest scope", () => {
    const { store, questId } = rig();
    expect(store.stepState.state(questId, "a")).toBe("pending");
    store.stepState.setState(questId, "a", "waiting");
    store.stepState.setHint(questId, { status: "x", lane: "working" });
    expect([...store.stepState.states(questId)]).toEqual([["a", "waiting"]]);
    expect(store.stepState.get(questId, "a")?.state).toBe("waiting");
  });
});
