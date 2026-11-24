import { describe, expect, it } from "bun:test";
import { makeRig } from "./support.js";

const FLOW = [
  "id: flow",
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      prompt: build {{title}}",
  "      agent: worker",
  "  - id: check",
  "    needs:",
  "      - build",
  "    uses: script",
  "    with:",
  "      shell: check",
  "  - id: gate",
  "    needs:",
  "      - check",
  "    uses: approval",
  "    with:",
  "      message: ship {{title}}?",
  "  - id: tell",
  "    needs:",
  "      - gate",
  "    uses: channel.send",
  "    with:",
  "      message: shipped",
].join("\n");

const LOOP = [
  "id: loop",
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      prompt: build",
  "      agent: worker",
  "  - id: check",
  "    needs:",
  "      - build",
  "    uses: script",
  "    with:",
  "      shell: check",
  "    on:",
  "      fail:",
  "        goto: build",
  "        prompt: fix {{detail}}",
  "        maxLoops: 2",
  "        exhausted: out of loops",
  "  - id: tell",
  "    needs:",
  "      - check",
  "    uses: channel.send",
  "    with:",
  "      message: green",
].join("\n");

const WAIT = [
  "id: waiting",
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      prompt: build",
  "      agent: worker",
  "  - id: fix",
  "    uses: agent",
  "    needs:",
  "      - build",
  "    when: input.given == true",
  "    with:",
  "      agent: worker",
  "      prompt: fix",
  "  - id: ci",
  "    uses: wait",
  "    needs:",
  "      - fix",
  "    with:",
  "      triggers:",
  "        - when: custom.ci",
  "          match:",
  '            quest: "{{quest.id}}"',
  "            state: green",
  "          then:",
  "            uses: wait.resolve",
  "            with:",
  "              outcome: success",
  "        - when: custom.ci",
  "          match:",
  '            quest: "{{quest.id}}"',
  "            state: red",
  "          then:",
  "            uses: wait.resolve",
  "            with:",
  "              outcome: fail",
  "        - when: custom.ci",
  "          match:",
  '            quest: "{{quest.id}}"',
  "            state: flaky",
  "          then:",
  "            uses: wait.resolve",
  "            with:",
  "              outcome: fail",
  "        - when: quest.steer",
  "          match:",
  '            quest: "{{quest.id}}"',
  "          then:",
  "            uses: wait.resolve",
  "            with:",
  "              outcome: fail",
  "    on:",
  "      fail:",
  "        goto: fix",
  "        prompt: handle {{detail}}",
  "        maxLoops: 4",
  "  - id: tell",
  "    needs:",
  "      - ci",
  "    uses: channel.send",
  "    with:",
  "      message: finished",
].join("\n");

const tree = { "pipelines/flow.yaml": FLOW, "pipelines/loop.yaml": LOOP, "pipelines/waiting.yaml": WAIT };

describe("behavior: step flow", () => {
  it("runs agent, shell, approval and notify through to done", async () => {
    const rig = makeRig({ tree });
    const id = await rig.engine.commands.start(rig.rt.id, "add feature", { pipeline: "flow" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot("parked at approval");
    await rig.engine.commands.decide(id, "approve");
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot("approved");
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("loops back on fail and finishes once the check goes green", async () => {
    const rig = makeRig({ tree, shellResults: [false, true] });
    const id = await rig.engine.commands.start(rig.rt.id, "fix it", { pipeline: "loop" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("stops looping at maxLoops and parks the quest for a human", async () => {
    const rig = makeRig({ tree, shellResults: [false, false, false, false] });
    const id = await rig.engine.commands.start(rig.rt.id, "never green", { pipeline: "loop" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).needs_human).toBe(1);
  });

  it("waits for events, loops through the fix step on flaky and steer events, completes on the matching event", async () => {
    const rig = makeRig({ tree });
    const id = await rig.engine.commands.start(rig.rt.id, "ship it", { pipeline: "waiting" });
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: "other", state: "green" }, { key: "noise" });
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: id, state: "flaky", note: "n1" }, { key: "f1" });
    await rig.settle();
    await rig.engine.commands.message(id, "go left");
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: id, state: "green" }, { key: "g1" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("parks the quest when a failOn event arrives and the step has no fail rule", async () => {
    const rig = makeRig({
      tree: {
        "pipelines/bare.yaml": WAIT.replace(
          "    on:\n      fail:\n        goto: fix\n        prompt: handle {{detail}}\n        maxLoops: 4\n",
          "",
        ).replace("id: waiting", "id: bare"),
      },
    });
    const id = await rig.engine.commands.start(rig.rt.id, "ship it", { pipeline: "bare" });
    await rig.settle();
    rig.engine.bus.emit("custom.ci", { quest: id, state: "red" }, { key: "r1" });
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).needs_human).toBe(1);
  });
});
