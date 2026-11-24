import { describe, expect, it } from "bun:test";
import { makeRig, sleep } from "./support.js";

const BUILD = [
  "id: build",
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
].join("\n");

const FAST = "configVersion: 1\nrecovery:\n  retry: { max: 3, backoffSec: [0.01, 0.01] }\n";
const QUOTA = "configVersion: 1\nrecovery:\n  quotaCooldownMin: 30\n";
const tree = { "pipelines/build.yaml": BUILD };
const MINUTE = 60_000;

describe("behavior: recovery", () => {
  it("retries transient errors with backoff and then succeeds without spending fix loops", async () => {
    const rig = makeRig({
      tree,
      config: FAST,
      agentBehavior: (call) => (call <= 2 ? new Error("agent worker failed: 503 Service Unavailable") : undefined),
    });
    const id = await rig.engine.commands.start(rig.rt.id, "retry me", { pipeline: "build" });
    await rig.settle();
    rig.rt.dispatcher.tick(Date.now() + 1000);
    await rig.settle();
    rig.rt.dispatcher.tick(Date.now() + 1000);
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("gives up after the retry budget and asks for a human", async () => {
    const rig = makeRig({ tree, config: FAST, agentBehavior: () => new Error("agent worker failed: ECONNRESET") });
    const id = await rig.engine.commands.start(rig.rt.id, "always down", { pipeline: "build" });
    await rig.settle();
    for (let i = 0; i < 4; i++) {
      rig.rt.dispatcher.tick(Date.now() + 1000);
      await rig.settle();
    }
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).needs_human).toBe(1);
  });

  it("pauses on a quota error and resumes after the cooldown", async () => {
    let broke = true;
    const rig = makeRig({
      tree,
      config: QUOTA,
      agentBehavior: () => (broke ? new Error("You exceeded your current quota") : undefined),
    });
    const id = await rig.engine.commands.start(rig.rt.id, "needs credits", { pipeline: "build" });
    await rig.settle();
    rig.rt.dispatcher.tick(Date.now() + MINUTE);
    await rig.settle();
    broke = false;
    rig.rt.dispatcher.tick(Date.now() + 31 * MINUTE);
    await rig.settle();
    expect(rig.snapshot()).toMatchSnapshot();
    expect(rig.engine.store.quests.must(id).completed).toBe(1);
  });

  it("keeps a quota pause across a restart and resumes on the new engine", async () => {
    let broke = true;
    const rig = makeRig({
      tree,
      config: QUOTA,
      persistent: true,
      agentBehavior: () => (broke ? new Error("insufficient_quota") : undefined),
    });
    const id = await rig.engine.commands.start(rig.rt.id, "needs credits", { pipeline: "build" });
    await rig.settle();
    rig.engine.close();
    const next = rig.boot();
    await next.engine.recover();
    await next.settle();
    expect(next.summary()).toMatchSnapshot("after restart");
    expect(next.engine.store.quests.must(id).completed).toBe(0);
    broke = false;
    next.rt.dispatcher.tick(Date.now() + 31 * MINUTE);
    await next.settle();
    expect(next.snapshot()).toMatchSnapshot();
    expect(next.engine.store.quests.must(id).completed).toBe(1);
  });

  it("resumes a step interrupted by a restart on the new engine", async () => {
    const rig = makeRig({ tree, persistent: true, agentBehavior: (call) => (call === 1 ? "hang" : undefined) });
    const id = await rig.engine.commands.start(rig.rt.id, "interrupted", { pipeline: "build" });
    await sleep(60);
    rig.engine.store.quests.patch(id, { session_id: "sess-1" });
    const next = rig.boot();
    await next.engine.recover();
    await next.settle();
    expect(next.snapshot()).toMatchSnapshot();
    expect(next.engine.store.quests.must(id).completed).toBe(1);
  });
});
