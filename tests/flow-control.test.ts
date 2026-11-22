import { describe, expect, it } from "bun:test";
import { makeRig } from "./characterization/support.js";

const FAN = [
  "id: fan",
  "steps:",
  "  - { id: seed, uses: facts.set, with: { values: { topics: [alpha, beta, gamma] } } }",
  "  - id: research",
  "    needs: [seed]",
  "    uses: pipeline.call",
  "    map: { over: facts.topics, maxParallel: 2 }",
  "    with: { pipeline: topic, prompt: '{{ item }}', result: ready }",
  "  - { id: only-prod, needs: [research], uses: channel.send, when: \"has(labels.env) && labels.env == 'prod'\", with: { message: prod } }",
  "  - { id: summary, needs: [only-prod], uses: channel.send, with: { message: 'researched {{ steps.research.outputs.count }}' } }",
  "on:",
  "  cancel:",
  "    - { id: undo, uses: event.emit, with: { event: custom.fan.cancelled, payload: { by: test } } }",
].join("\n");

const TOPIC = [
  "id: topic",
  "steps:",
  "  - id: hold",
  "    uses: wait",
  "    with:",
  "      triggers:",
  "        - { when: custom.topic.go, match: { topic: '{{ prompt }}' }, then: { uses: wait.resolve, with: { outcome: success } } }",
  "  - { id: ready, needs: [hold], uses: channel.send, with: { message: 'ready {{ prompt }}' } }",
].join("\n");

const tree = { "pipelines/fan.yaml": FAN, "pipelines/topic.yaml": TOPIC };

const CANCEL_RETRY_MS = 1000;

function go(rig: ReturnType<typeof makeRig>, topic: string): void {
  rig.engine.bus.emit("custom.topic.go", { topic }, { key: `go:${topic}`, source: "test" });
}

describe("flow control end to end (no agent)", () => {
  it("fans out bounded calls, survives a restart, skips a false when and gathers the child outputs", async () => {
    const rig = makeRig({ tree, persistent: true });
    const id = await rig.engine.commands.start(rig.rt.id, "research", { pipeline: "fan" });
    await rig.settle();
    const kids = (r: typeof rig) => r.engine.store.links.callChildrenOf(id);
    expect(kids(rig)).toHaveLength(2);
    expect(rig.engine.store.stepState.state(id, "research")).toBe("waiting");

    rig.engine.close();
    const next = rig.boot();
    await next.engine.recover();
    await next.settle();
    expect(kids(next)).toHaveLength(2);

    go(next, "alpha");
    await next.settle();
    await next.settle();
    expect(kids(next)).toHaveLength(3);
    go(next, "beta");
    go(next, "gamma");
    for (let n = 0; n < 4; n++) await next.settle();

    const store = next.engine.store;
    expect(store.quests.must(id).completed).toBe(1);
    const research = store.outputs.all(id)["research"] as { count: number; items: { result: { text: string } }[] };
    expect(research.count).toBe(3);
    expect(research.items.map((item) => item.result.text)).toEqual(["ready alpha", "ready beta", "ready gamma"]);
    expect(store.stepState.state(id, "only-prod")).toBe("skipped");
    expect(store.outputs.all(id)["summary"]).toEqual({ text: "researched 3" });
    expect(kids(next)).toHaveLength(3);
  });

  it("stops every child and runs the compensation step when the parent is stopped", async () => {
    const rig = makeRig({ tree });
    const id = await rig.engine.commands.start(rig.rt.id, "research", { pipeline: "fan" });
    await rig.settle();
    const kids = rig.engine.store.links.callChildrenOf(id);
    expect(kids).toHaveLength(2);
    await rig.engine.commands.stop(id, "stopped by test");
    for (let n = 0; n < 3; n++) {
      await rig.settle();
      await rig.engine.worker.tick(Date.now() + CANCEL_RETRY_MS * 2);
    }
    await rig.settle();
    const store = rig.engine.store;
    expect(kids.map((kid) => store.quests.must(kid).terminated)).toEqual([1, 1]);
    expect(store.stepState.state(id, "undo")).toBe("succeeded");
    expect(store.events.bus(["custom.fan.cancelled"], 0).map((event) => event.payload)).toEqual([{ by: "test" }]);
    expect(store.quests.must(id).terminated).toBe(1);
  });
});
