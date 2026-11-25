import { describe, expect, it } from "bun:test";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { makeHarness } from "./harness.js";

const ROUTE = 'ROUTE: {"pipeline":"general","title":"tidy docs","prompt":"tidy the docs folder","confidence":0.9}';

async function setup(replies: string[], options: Record<string, unknown> = {}) {
  const h = await makeHarness({ replies: { router: replies } });
  const root = join(import.meta.dir, "../examples/packs/general");
  for (const folder of ["agents", "pipelines"]) cpSync(join(root, folder), join(h.repo, ".arise", folder), { recursive: true });
  h.engine.reloadAll();
  const id = await h.engine.commands.start(h.rt.name, "tidy the docs", {
    pipeline: "router",
    facts: { "route.with": { pipelines: ["general"], ...options }, "plan.mode": "direct" },
  });
  return { ...h, id };
}

describe("router", () => {
  it("calls only the allowed pipeline and preserves origin facts and confidence on the child", async () => {
    const h = await setup([ROUTE]);
    await h.settle();
    await h.settle();
    await h.settle();
    const child = h.engine.store.quests.all().find((q) => q.id !== h.id);
    expect(child?.pipeline).toBe("general");
    expect(child?.prompt).toBe("tidy the docs folder");
    expect(h.engine.store.links.callParents(child?.id ?? "")).toEqual([h.id]);
    expect(h.engine.store.quests.must(child?.id ?? "").completed).toBe(1);
    expect(h.engine.queries.view(h.engine.store.quests.must(h.id)).status).toBe("cleared");
    expect(h.engine.store.facts.all(child?.id ?? "")).toMatchObject({
      "plan.mode": "direct",
      route: { by: "llm", confidence: 0.9 },
    });
    expect(h.engine.store.outputs.all(h.id)["route"]).toMatchObject({
      pipeline: "general",
      title: "tidy docs",
      prompt: "tidy the docs folder",
      confidence: 0.9,
    });
    h.engine.close();
  });
  it("asks on low confidence and routes after the answer", async () => {
    const h = await setup([ROUTE.replace("0.9", "0.2"), ROUTE]);
    await h.settle();
    expect(h.engine.queries.view(h.engine.store.quests.must(h.id)).status).toBe("awaiting_answers");
    expect(h.engine.store.quests.all()).toHaveLength(1);
    await h.engine.commands.decide(h.id, "answer", "general");
    await h.settle();
    await h.settle();
    expect(h.engine.store.quests.all().some((q) => q.pipeline === "general")).toBe(true);
    h.engine.close();
  });
  it("rejects an enabled pipeline outside the allowlist", async () => {
    const bad = ROUTE.replace('"general"', '"code-quest"');
    const h = await setup([bad, bad, bad]);
    await h.settle();
    expect(h.engine.store.quests.must(h.id).needs_human_reason).toContain("unknown pipeline code-quest");
    expect(h.engine.store.quests.all()).toHaveLength(1);
    h.engine.close();
  });
  it.each([{ ask: false }, { mode: "autonomous" }, { maxRounds: 0 }])(
    "fails closed when questions cannot be asked: %j",
    async (options) => {
      const h = await setup(["QUESTIONS:\n1. Which docs?\nA) All\nB) Some\nRecommended: A"], options);
      await h.settle();
      expect(h.engine.store.quests.must(h.id).needs_human_reason).toContain("questions are disabled or the question budget is exhausted");
      expect(h.engine.store.quests.all()).toHaveLength(1);
      h.engine.close();
    },
  );
});
