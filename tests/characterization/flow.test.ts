import { describe, expect, it } from "bun:test";
import { makeRig } from "./support.js";

const FLOW = [
  "id: flow",
  "steps:",
  "  - { id: build, kind: agent, bot: worker, prompt: 'build {{title}}' }",
  "  - { id: check, kind: shell, needs: [build], with: { run: check } }",
  "  - { id: gate, kind: approval, needs: [check], with: { text: 'ship {{title}}?' } }",
  "  - { id: tell, kind: notify, needs: [gate], with: { text: shipped } }",
].join("\n");

const LOOP = [
  "id: loop",
  "steps:",
  "  - { id: build, kind: agent, bot: worker, prompt: build }",
  "  - id: check",
  "    kind: shell",
  "    needs: [build]",
  "    with: { run: check }",
  "    on: { fail: { goto: build, prompt: 'fix {{detail}}', maxLoops: 2, exhausted: out of loops } }",
  "  - { id: tell, kind: notify, needs: [check], with: { text: green } }",
].join("\n");

const WAIT = [
  "id: waiting",
  "steps:",
  "  - { id: build, kind: agent, bot: worker, prompt: build }",
  "  - id: ci",
  "    kind: wait",
  "    needs: [build]",
  "    until:",
  "      - { event: custom.ci, match: { quest: '{{quest.id}}', state: green } }",
  "    failOn: { event: custom.ci, match: { quest: '{{quest.id}}', state: red } }",
  "    react:",
  "      - { event: custom.ci, match: { quest: '{{quest.id}}', state: flaky }, bot: worker, prompt: 'rerun {{event.note}}' }",
  "      - { event: quest.steer, match: { quest: '{{quest.id}}' }, bot: worker, prompt: 'steer {{event.text}}' }",
  "  - { id: tell, kind: notify, needs: [ci], with: { text: finished } }",
].join("\n");

const tree = { "pipelines/flow.yaml": FLOW, "pipelines/loop.yaml": LOOP, "pipelines/waiting.yaml": WAIT };

describe("characterization: step flow", () => {
  it("runs agent, shell, approval and notify through to done", async () => {
    const rig = makeRig({ tree });
    const id = await rig.engine.quest(rig.rt.id, "add feature", { pipeline: "flow" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot("parked at approval");
    await rig.engine.approve(id);
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot("approved");
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("loops back on fail and finishes once the check goes green", async () => {
    const rig = makeRig({ tree, shellResults: [false, true] });
    const id = await rig.engine.quest(rig.rt.id, "fix it", { pipeline: "loop" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("stops looping at maxLoops and parks the quest for a human", async () => {
    const rig = makeRig({ tree, shellResults: [false, false, false, false] });
    const id = await rig.engine.quest(rig.rt.id, "never green", { pipeline: "loop" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).needs_human).toBe(1);
  });

  it("waits for events, reacts to flaky and steer events, completes on the matching event", async () => {
    const rig = makeRig({ tree });
    const id = await rig.engine.quest(rig.rt.id, "ship it", { pipeline: "waiting" });
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: "other", state: "green" }, { key: "noise" });
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: id, state: "flaky", note: "n1" }, { key: "f1" });
    await rig.settle();
    await rig.engine.steer(id, "go left");
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: id, state: "green" }, { key: "g1" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("fails the wait step on a failOn event", async () => {
    const rig = makeRig({ tree });
    const id = await rig.engine.quest(rig.rt.id, "ship it", { pipeline: "waiting" });
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: id, state: "red" }, { key: "r1" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).needs_human).toBe(1);
  });
});
