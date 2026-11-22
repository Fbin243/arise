import { describe, expect, it } from "bun:test";
import { Store } from "../store/index.js";
import { callKind } from "../store/links.js";
import { setup } from "../recovery/test-support.js";
import { MAX_CALL_DEPTH, callDepth } from "./calls.js";

const CHILD = "steps:\n  - { id: work, uses: channel.send, with: { message: 'hello {{ prompt }}' } }\n";
const GATED = "steps:\n  - { id: gate, uses: approval, with: { message: ok } }\n";

const PARENT = [
  "steps:",
  "  - id: call",
  "    uses: pipeline.call",
  "    with: { pipeline: child, prompt: world, facts: { k: 1 }, labels: { team: x }, result: work }",
  "  - { id: after, uses: channel.send, needs: [call], with: { message: 'got {{ steps.call.outputs.result.text }}' } }",
].join("\n");

function rig(child: string = CHILD, parent: string = PARENT) {
  return setup({ children: true, files: { "pipelines/child.yaml": child }, pipelineYaml: parent });
}

function childOf(t: ReturnType<typeof rig>): string {
  const [id] = t.store.links.callChildren(t.questId, "call");
  if (id === undefined) throw new Error("no child");
  return id;
}

describe("pipeline.call", () => {
  it("starts a linked child, waits for it and returns its outputs to the parent step", async () => {
    const t = rig();
    await t.dispatcher.idle();
    expect(t.store.stepState.state(t.questId, "call")).toBe("waiting");
    const child = childOf(t);
    expect(t.store.quests.must(child)).toMatchObject({ pipeline: "child", prompt: "world" });
    expect(t.store.facts.get(child, "k")).toBe(1);
    expect(t.store.labels.all(child)["team"]).toBe("x");
    expect(t.store.links.parents(child, "spawn")).toEqual([]);
    expect(t.store.links.callParents(child)).toEqual([t.questId]);
    await t.drain();
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    expect(t.store.outputs.all(t.questId)["call"]?.["result"]).toEqual({ text: "hello world" });
    expect(t.store.outputs.all(t.questId)["after"]).toEqual({ text: "got hello world" });
    expect(t.store.links.callChildren(t.questId, "call")).toEqual([child]);
  });

  it("fails the parent step when the child is stopped", async () => {
    const t = rig(GATED);
    await t.dispatcher.idle();
    t.life.terminate(childOf(t), "someone stopped it");
    await t.drain();
    expect(t.store.stepState.state(t.questId, "call")).toBe("failed");
    expect(t.store.steps.list(t.questId).find((r) => r.step_id === "call")?.detail).toContain("was stopped");
    expect(t.store.quests.must(t.questId).needs_human).toBe(1);
  });

  it("adopts the same child after a restart instead of starting another", async () => {
    const t = rig(GATED);
    await t.dispatcher.idle();
    const child = childOf(t);
    const again = t.restart();
    await again.recover();
    await again.idle();
    expect(t.store.links.callChildren(t.questId, "call")).toEqual([child]);
    expect(t.store.quests.all()).toHaveLength(2);
    expect(t.store.stepState.state(t.questId, "call")).toBe("waiting");
  });

  it("adopts the child of a call step that was running when the daemon died", async () => {
    const t = rig(GATED);
    await t.dispatcher.idle();
    const child = childOf(t);
    t.seed("call", "running");
    const again = t.restart();
    await again.recover();
    await again.idle();
    expect(t.store.links.callChildren(t.questId, "call")).toEqual([child]);
    expect(t.store.quests.all()).toHaveLength(2);
    expect(t.store.stepState.state(t.questId, "call")).toBe("waiting");
  });

  it("stops the active child and starts a fresh one when the step is redone", async () => {
    const t = rig(GATED);
    await t.dispatcher.idle();
    const first = childOf(t);
    t.life.machine.step(t.questId, "call", { type: "reset", cause: "loop" });
    await t.drain();
    expect(t.stopped).toContain(first);
    expect(t.store.quests.must(first).terminated).toBe(1);
    expect(t.store.stepState.mark(t.questId, "call", "call")).toBeUndefined();
  });
});

describe("structured cancellation", () => {
  const PARENT_UNDO = [
    "steps:",
    "  - { id: call, uses: pipeline.call, with: { pipeline: child } }",
    "on:",
    "  cancel:",
    "    - { id: undo, uses: channel.send, with: { message: undone } }",
    "    - { id: tidy, uses: channel.send, with: { message: tidied } }",
  ].join("\n");

  it("cancelling the parent stops the child, then runs the compensation steps once", async () => {
    const t = rig(GATED, PARENT_UNDO);
    await t.dispatcher.idle();
    const child = childOf(t);
    t.life.terminate(t.questId, "stopped by human");
    await t.drain();
    expect(t.stopped).toEqual([child]);
    expect(t.store.quests.must(child).terminated).toBe(1);
    expect(t.store.stepState.state(t.questId, "undo")).toBe("succeeded");
    expect(t.store.stepState.state(t.questId, "tidy")).toBe("succeeded");
    expect(t.store.outputs.all(t.questId)["undo"]).toEqual({ text: "undone" });
    await t.worker.tick(Date.now() + 10_000);
    await t.drain(1);
    expect(t.kinds().filter((kind) => kind === "compensation")).toHaveLength(2);
  });

  it("runs compensation steps even when the quest time budget is already spent", async () => {
    const t = rig(GATED, PARENT_UNDO);
    await t.dispatcher.idle();
    t.store.quests.patch(t.questId, { started_at: Date.now() - 10 * 3_600_000 });
    t.life.terminate(t.questId, "stopped");
    await t.drain();
    expect(t.store.stepState.state(t.questId, "undo")).toBe("succeeded");
    expect(t.store.quests.must(t.questId).needs_human).toBe(0);
  });

  it("does not compensate a quest that had already completed", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - { id: a, uses: channel.send }\non:\n  cancel:\n    - { id: undo, uses: channel.send }\n",
      children: true,
    });
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    t.life.terminate(t.questId, "late stop");
    await t.drain();
    expect(t.store.stepState.state(t.questId, "undo")).toBe("pending");
  });
});

describe("call depth", () => {
  it("counts the chain of calling quests and stops at the cap", () => {
    const store = new Store();
    const ids = Array.from({ length: MAX_CALL_DEPTH + 2 }, (_, n) => `q${String(n)}`);
    for (const id of ids) store.quests.insert({ id, repoId: null, title: id, prompt: id, pipeline: "x", at: 1 });
    ids.slice(1).forEach((id, n) => store.links.add(ids[n] ?? "", id, callKind("s", "t")));
    expect(callDepth(store, "q0")).toBe(0);
    expect(callDepth(store, "q3")).toBe(3);
    expect(callDepth(store, ids[ids.length - 1] ?? "")).toBe(MAX_CALL_DEPTH + 1);
  });
});
