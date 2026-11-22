import { describe, expect, it } from "bun:test";
import { defineAction, outcome, z } from "@arise/sdk/plugin";
import { CONTENTION_RETRY_MS } from "../fsm/transition.js";
import { JOB_QUEST_TIMER } from "../jobs/kinds.js";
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
    options: z.object({ name: z.string(), pause: z.number().default(15), agent: z.string().optional() }).strict(),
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

describe("semaphore contention", () => {
  const LIMIT = "limits:\n  semaphores:\n    model: { test/work: 1 }\n";
  const KEY = "model:test/work";
  const SEED = "  - { id: seed, uses: facts.set, with: { values: { topics: [a, b, c] } } }";
  const MAPPED = [
    "steps:",
    SEED,
    "  - id: each",
    "    needs: [seed]",
    "    uses: probe.work",
    "    map: { over: facts.topics, maxParallel: 2 }",
    "    with: { name: '{{ item }}', agent: worker }",
    "  - { id: after, needs: [each], uses: channel.send, with: { message: 'n={{ steps.each.outputs.count }}' } }",
  ].join("\n");
  const PLAIN = ["steps:", SEED, "  - { id: each, needs: [seed], uses: agent, with: { agent: worker, prompt: go } }"].join("\n");

  async function contend(t: ReturnType<typeof setup>, rounds: number): Promise<void> {
    const max = t.pipeline.engineDeps.config.recovery.retry.max;
    expect(rounds).toBeGreaterThan(max);
    for (let round = 0; round < rounds; round++) {
      await t.dispatcher.idle();
      const before = Date.now();
      expect(t.store.stepState.state(t.questId, "each")).toBe("retry_wait");
      expect(t.store.stepState.counter(t.questId, "each", "retry")).toBe(0);
      expect(t.store.quests.must(t.questId).needs_human).toBe(0);
      const timer = t.store.jobs.byDedupe(`${JOB_QUEST_TIMER}:${t.questId}:each`);
      expect(timer?.runAt).toBeLessThanOrEqual(before + CONTENTION_RETRY_MS);
      expect(timer?.runAt).toBeGreaterThan(before - 5_000);
      t.dispatcher.continueQuest(t.questId);
    }
    await t.dispatcher.idle();
    expect(t.store.stepState.state(t.questId, "each")).toBe("retry_wait");
    expect(t.store.stepState.counter(t.questId, "each", "retry")).toBe(0);
    expect(t.kinds()).not.toContain("retry");
    expect(t.kinds()).not.toContain("resumed");
  }

  it("keeps a mapped step queued past retry.max without spending the failure budget, then completes after release", async () => {
    const p = probe();
    const t = setup({ actions: [probeAction(p)], config: LIMIT, pipelineYaml: MAPPED });
    t.store.semaphores.acquire({ key: KEY, holder: "other", limit: 1, now: Date.now(), until: null });
    await contend(t, 5);
    expect(p.calls).toEqual({});
    t.store.semaphores.releaseHolder("other");
    for (let round = 0; round < 4 && t.store.quests.must(t.questId).completed === 0; round++) {
      t.dispatcher.continueQuest(t.questId);
      await t.dispatcher.idle();
    }
    expect(p.peak).toBe(1);
    expect(t.store.stepState.counter(t.questId, "each", "retry")).toBe(0);
    expect(p.calls).toEqual({ a: 1, b: 1, c: 1 });
    expect(t.store.outputs.all(t.questId)["each"]?.["count"]).toBe(3);
    expect(t.store.quests.must(t.questId).completed).toBe(1);
    expect(t.store.semaphores.held(KEY, Date.now())).toBe(0);
  });

  it("keeps a plain agent step queued past retry.max and runs it once the holder leaves", async () => {
    const t = setup({ config: LIMIT, pipelineYaml: PLAIN });
    t.store.semaphores.acquire({ key: KEY, holder: "other", limit: 1, now: Date.now(), until: null });
    await contend(t, 5);
    expect(t.fake.prompts).toEqual([]);
    t.store.semaphores.releaseHolder("other");
    t.dispatcher.continueQuest(t.questId);
    await t.dispatcher.idle();
    expect(t.fake.prompts).toHaveLength(1);
    expect(t.store.quests.must(t.questId).completed).toBe(1);
  });

  it("still spends the retry budget for a genuine transient failure", async () => {
    const p = probe();
    p.failOnce.add("a");
    const t = setup({ actions: [probeAction(p)], config: LIMIT, pipelineYaml: MAPPED });
    await t.dispatcher.idle();
    expect(t.store.stepState.state(t.questId, "each")).toBe("retry_wait");
    expect(t.store.stepState.counter(t.questId, "each", "retry")).toBe(1);
  });
});
