import { afterEach, expect, test } from "bun:test";
import { Lifecycle, Store } from "@arise/core";
import { detectQuest, type DetectionInput } from "./quest-detector.js";

const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function fixture() {
  const store = new Store();
  stores.push(store);
  const life = new Lifecycle(store);
  const id = life.createQuest(null, "task", "simple");
  const input = (): DetectionInput => ({
    quest: store.quests.must(id),
    events: store.questEvents.recent(id, 256),
    transitions: store.transitions.recent(id, 256),
    steps: store.steps.list(id),
    gates: new Set(["gate"]),
    now: Date.now() + 25 * 3_600_000,
  });
  return { store, life, id, input };
}

test("groups similar repeated errors without depending on changing counts", () => {
  const f = fixture();
  for (let i = 1; i <= 3; i++) f.life.needsHuman(f.id, `build: refusal ${i} requires design sign-off`);
  const findings = detectQuest(f.input(), {});
  expect(findings.find((r) => r.reason === "repeated_failure")).toMatchObject({
    count: 3,
    evidence: expect.arrayContaining([expect.any(String)]),
  });
  const first = findings[0]?.key;
  f.life.needsHuman(f.id, "build: refusal 12 requires design sign-off");
  expect(detectQuest(f.input(), {})[0]?.key).toBe(first);
  expect(detectQuest(f.input(), { repeatFailures: 5 }).some((r) => r.reason === "repeated_failure")).toBe(false);
});

test("does not combine unrelated errors and clears failure history after success", () => {
  const f = fixture();
  for (const detail of ["one", "two", "three"]) f.life.needsHuman(f.id, detail);
  expect(detectQuest(f.input(), {}).some((r) => r.reason === "repeated_failure")).toBe(false);
  for (let i = 0; i < 3; i++) f.life.needsHuman(f.id, "same error");
  f.store.transitions.add({
    questId: f.id,
    stepId: "build",
    from: "running",
    to: "succeeded",
    event: "outcome:success",
    at: Date.now() + 1,
  });
  expect(detectQuest(f.input(), {}).some((r) => r.reason === "repeated_failure")).toBe(false);
});

test("detects repeated step cycles only when a revision or failure occurred", () => {
  const f = fixture();
  for (let i = 0; i < 9; i++)
    f.store.transitions.add({ questId: f.id, stepId: ["a", "b", "c"][i % 3] ?? "a", from: "ready", to: "running", event: "start", at: i });
  expect(detectQuest(f.input(), {}).some((r) => r.reason === "cycle")).toBe(false);
  f.store.transitions.add({ questId: f.id, stepId: "c", from: "running", to: "failed", event: "outcome:revise", at: 10 });
  expect(detectQuest(f.input(), {}).find((r) => r.reason === "cycle")?.count).toBe(9);
  const fingerprint = detectQuest(f.input(), {}).find((r) => r.reason === "cycle")?.key;
  f.store.transitions.add({ questId: f.id, stepId: "a", from: "ready", to: "running", event: "start", at: 11 });
  expect(detectQuest(f.input(), {}).find((r) => r.reason === "cycle")?.key).toBe(fingerprint);
  expect(detectQuest(f.input(), { repeatCycles: 4 }).some((r) => r.reason === "cycle")).toBe(false);
});

test("detects event silence, long human blocks and reminder-only gates", () => {
  const f = fixture();
  f.store.steps.set(f.id, "build", "running");
  f.store.steps.set(f.id, "gate", "wait");
  f.life.needsHuman(f.id, "help");
  const findings = detectQuest(f.input(), {});
  expect(findings.map((r) => r.reason)).toEqual(["idle", "gate", "blocked"]);
  expect(findings.find((r) => r.reason === "gate")?.step).toBe("gate");
  expect(detectQuest({ ...f.input(), now: Date.now() }, {})).toEqual([]);
});

test("ignores completed, terminated and disabled quests and fresh activity", () => {
  const f = fixture();
  f.store.steps.set(f.id, "build", "running");
  const input = f.input();
  input.events.push({ id: "fresh", kind: "activity", detail: "working", ts: input.now });
  expect(detectQuest(input, {})).toEqual([]);
  expect(detectQuest({ ...f.input(), activityAt: input.now }, {})).toEqual([]);
  expect(detectQuest(f.input(), { enabled: false })).toEqual([]);
  f.life.complete(f.id);
  expect(detectQuest(f.input(), {})).toEqual([]);
  f.store.quests.patch(f.id, { completed: 0, terminated: 1 });
  expect(detectQuest(f.input(), {})).toEqual([]);
});
