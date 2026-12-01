import { expect, test } from "bun:test";
import { Store } from "./index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("named sessions survive reopen without becoming steps or replacing step state", () => {
  const dir = mkdtempSync(join(tmpdir(), "opencode", "arise-sessions-"));
  const file = join(dir, "state.db");
  const first = new Store(file);
  first.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  first.stepState.setState("q", "review", "running");
  first.stepState.setSession("q", "review", "s1", { agent: "reader", step: "inspect" });
  first.close();
  const reopened = new Store(file);
  try {
    expect(reopened.stepState.sessions("q")).toEqual([{ name: "review", sessionId: "s1", agent: "reader", step: "inspect" }]);
    expect(reopened.stepState.state("q", "review")).toBe("running");
    reopened.stepState.setSession("q", "review", "s2", { agent: "reader", step: "inspect-again" });
    expect(reopened.stepState.session("q", "review")).toBe("s2");
    expect(reopened.stepState.states("q").size).toBe(1);
  } finally {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

function rig() {
  const store = new Store();
  store.quests.insert({ id: "q", repoId: null, title: "t", prompt: "p", pipeline: "p", at: 1 });
  return store;
}

test("tracks state per step and hides the quest scope from the state map", () => {
  const s = rig().stepState;
  expect(s.state("q", "a")).toBe("pending");
  s.setState("q", "a", "running");
  s.setHint("q", { status: "x", lane: "working" });
  expect(s.state("q", "a")).toBe("running");
  expect([...s.states("q")]).toEqual([["a", "running"]]);
  expect(s.get("q", "a")).toMatchObject({ stepId: "a", state: "running" });
  expect(s.list("q")).toHaveLength(2);
});

test("keeps counters, loops, marks, waiting clock and handled events", () => {
  const s = rig().stepState;
  s.setCounter("q", "a", "retry", 2);
  s.setCounter("q", "a", "resume", 1);
  s.setCounter("q", "a", "quota", 3);
  expect([s.counter("q", "a", "retry"), s.counter("q", "a", "resume"), s.counter("q", "a", "quota")]).toEqual([2, 1, 3]);
  s.clearCounters("q", "a");
  expect([s.counter("q", "a", "retry"), s.counter("q", "a", "resume"), s.counter("q", "a", "quota")]).toEqual([0, 0, 0]);
  s.setCounter("q", "never", "retry", 0);
  expect(s.get("q", "never")).toBeUndefined();
  expect(s.bumpLoop("q", "a", "fail")).toBe(1);
  expect(s.bumpLoop("q", "a", "fail")).toBe(2);
  expect(s.loopCount("q", "a", "fail")).toBe(2);
  expect(s.loopCounts("q", "a")).toEqual({ fail: 2 });
  s.setMark("q", "a", "m", 5);
  expect(s.mark("q", "a", "m")).toBe(5);
  s.setWaitingSince("q", "a", 99);
  expect(s.waitingSince("q", "a")).toBe(99);
  s.setHandled("q", "a", ["e1"]);
  expect(s.handled("q", "a")).toEqual(["e1"]);
  s.setCounter("q", "a", "retry", 4);
  s.clearAllCounters("q");
  expect(s.counter("q", "a", "retry")).toBe(0);
});

test("stores sessions, pauses, hints and the rerun flag at quest scope", () => {
  const s = rig().stepState;
  s.setSession("q", "plan", "s1");
  expect(s.session("q", "plan")).toBe("s1");
  expect(s.sessions("q")).toEqual([{ name: "plan", sessionId: "s1" }]);
  s.clearSessions("q");
  expect(s.sessions("q")).toEqual([]);
  expect(s.pause("q")).toBeUndefined();
  s.setPause("q", { reason: "quota", until: 50 });
  expect(s.pause("q")).toEqual({ reason: "quota", until: 50 });
  expect(s.pausedQuests()).toEqual([{ questId: "q", pause: { reason: "quota", until: 50 } }]);
  s.clearPause("q");
  expect(s.pausedQuests()).toEqual([]);
  s.setHint("q", { status: "x", lane: "ready" });
  expect(s.hint("q")).toEqual({ status: "x", lane: "ready" });
  s.setHint("q", null);
  expect(s.hint("q")).toBeUndefined();
  expect(s.rerun("q")).toBe(false);
  s.setRerun("q", true);
  expect(s.rerun("q")).toBe(true);
  s.setRerun("q", false);
  expect(s.rerun("q")).toBe(false);
});

test("clears marks by name prefix without touching other marks", () => {
  const s = rig().stepState;
  s.clearMarks("q", "a", ["call"]);
  expect(s.get("q", "a")).toBeUndefined();
  s.setMark("q", "a", "call", "t");
  s.setMark("q", "a", "call.2", "u");
  s.setMark("q", "a", "map", { r: 1 });
  s.setMark("q", "a", "callback", "keep");
  s.clearMarks("q", "a", ["call", "map"]);
  expect([s.mark("q", "a", "call"), s.mark("q", "a", "call.2"), s.mark("q", "a", "map")]).toEqual([undefined, undefined, undefined]);
  expect(s.mark("q", "a", "callback")).toBe("keep");
});
