import { describe, expect, it } from "bun:test";
import { defineAction, outcome, z } from "@arise/sdk/plugin";
import { setup } from "../recovery/test-support.js";

interface Probe {
  active: number;
  peak: number;
  calls: Record<string, number>;
  failOnce: Set<string>;
}

function probeAction(shared: Probe) {
  return defineAction({
    id: "probe.work",
    options: z.object({ name: z.string(), pause: z.number().default(15) }).strict(),
    outputs: z.object({ upper: z.string() }),
    parallelSafe: true,
    async run(ctx) {
      const { name, pause } = ctx.with;
      shared.calls[name] = (shared.calls[name] ?? 0) + 1;
      shared.active++;
      shared.peak = Math.max(shared.peak, shared.active);
      await new Promise((resolve) => setTimeout(resolve, pause));
      shared.active--;
      if (shared.failOnce.delete(name)) throw new Error("ECONNRESET while working");
      if (name === "bad") return outcome("fail", "bad item");
      return outcome("success", name, { upper: name.toUpperCase() });
    },
  });
}

function probe(): Probe {
  return { active: 0, peak: 0, calls: {}, failOnce: new Set() };
}

function pipeline(list: string, extra = ""): string {
  return [
    "steps:",
    `  - { id: seed, uses: facts.set, with: { values: { topics: ${list} } } }`,
    "  - id: each",
    "    needs: [seed]",
    "    uses: probe.work",
    `    map: { over: facts.topics, maxParallel: 2${extra} }`,
    "    with: { name: '{{ item }}' }",
    "  - { id: after, needs: [each], uses: channel.send, with: { message: 'n={{ steps.each.outputs.count }}' } }",
  ].join("\n");
}

describe("map fan-out", () => {
  it("runs the step once per item, bounded by maxParallel, and gathers the outputs in order", async () => {
    const p = probe();
    const t = setup({ actions: [probeAction(p)], pipelineYaml: pipeline("[a, b, c, d, e]") });
    await t.dispatcher.idle();
    expect(p.peak).toBe(2);
    expect(t.store.outputs.all(t.questId)["each"]).toEqual({
      items: [{ upper: "A" }, { upper: "B" }, { upper: "C" }, { upper: "D" }, { upper: "E" }],
      count: 5,
    });
    expect(t.store.outputs.all(t.questId)["after"]).toEqual({ text: "n=5" });
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("fails the step after every item ran and names the failed ones", async () => {
    const p = probe();
    const t = setup({ actions: [probeAction(p)], pipelineYaml: pipeline("[a, bad, c]") });
    await t.dispatcher.idle();
    expect(t.store.stepState.state(t.questId, "each")).toBe("failed");
    expect(t.store.steps.list(t.questId).find((r) => r.step_id === "each")?.detail).toBe("1 of 3 items failed: #1: bad item");
    expect(p.calls).toEqual({ a: 1, bad: 1, c: 1 });
    expect(t.store.stepState.state(t.questId, "after")).toBe("pending");
  });

  it("keeps finished items when the step is retried so only the unfinished item runs again", async () => {
    const p = probe();
    p.failOnce.add("b");
    const t = setup({ actions: [probeAction(p)], pipelineYaml: pipeline("[a, b, c]") });
    await t.dispatcher.idle();
    expect(t.store.stepState.state(t.questId, "each")).toBe("retry_wait");
    t.dispatcher.continueQuest(t.questId);
    await t.dispatcher.idle();
    expect(p.calls).toEqual({ a: 1, b: 2, c: 1 });
    expect(t.store.outputs.all(t.questId)["each"]?.["count"]).toBe(3);
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("serves an empty list with an empty result", async () => {
    const p = probe();
    const t = setup({ actions: [probeAction(p)], pipelineYaml: pipeline("[]") });
    await t.dispatcher.idle();
    expect(t.store.outputs.all(t.questId)["each"]).toEqual({ items: [], count: 0 });
  });

  it("blocks the quest with a clear error when map.over is not a list", async () => {
    const t = setup({ actions: [probeAction(probe())], pipelineYaml: pipeline("not-a-list") });
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("map.over facts.topics did not resolve to a list");
  });
});

describe("map with pipeline.call", () => {
  const CHILD =
    "steps:\n  - { id: gate, uses: approval, with: { message: ok } }\n  - { id: done, needs: [gate], uses: channel.send, with: { message: 'done {{ prompt }}' } }\n";
  const PARENT = [
    "steps:",
    "  - { id: seed, uses: facts.set, with: { values: { topics: [x, y, z] } } }",
    "  - id: each",
    "    needs: [seed]",
    "    uses: pipeline.call",
    "    map: { over: facts.topics, maxParallel: 2 }",
    "    with: { pipeline: child, prompt: '{{ item }}', result: done }",
  ].join("\n");

  it("keeps at most maxParallel children in flight and starts the next as each one finishes", async () => {
    const t = setup({ children: true, files: { "pipelines/child.yaml": CHILD }, pipelineYaml: PARENT });
    await t.dispatcher.idle();
    const kids = () => t.store.links.callChildrenOf(t.questId);
    expect(kids()).toHaveLength(2);
    const [first] = kids();
    await t.pipeline.signal(first ?? "", { kind: "decide", choice: "approve" });
    await t.drain();
    expect(kids()).toHaveLength(3);
    const approved = new Set<string>([first ?? ""]);
    for (let round = 0; round < 40 && t.store.quests.must(t.questId).completed === 0; round++) {
      for (const id of kids()) {
        if (approved.has(id) || t.store.stepState.state(id, "gate") !== "needs_human") continue;
        approved.add(id);
        await t.pipeline.signal(id, { kind: "decide", choice: "approve" });
      }
      await t.drain(1);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    const outputs = t.store.outputs.all(t.questId)["each"] as { items: { result: { text: string } }[]; count: number };
    expect(outputs.count).toBe(3);
    expect(outputs.items.map((item) => item.result.text)).toEqual(["done x", "done y", "done z"]);
  });

  it("cancelling the parent stops every in-flight child", async () => {
    const t = setup({ children: true, files: { "pipelines/child.yaml": CHILD }, pipelineYaml: PARENT });
    await t.dispatcher.idle();
    const kids = t.store.links.callChildrenOf(t.questId);
    t.life.terminate(t.questId, "stopped");
    await t.drain();
    expect(t.stopped.sort()).toEqual([...kids].sort());
    expect(kids.map((id) => t.store.quests.must(id).terminated)).toEqual([1, 1]);
  });
});
