import { describe, expect, it } from "bun:test";
import { makeHarness } from "./harness.js";

const ROUTE = 'ROUTE: {"pipeline":"general","title":"tidy docs","prompt":"tidy the docs folder"}';

describe("intake orchestrator", () => {
  it("calls the chosen pipeline as a linked child quest and finishes when the child does", async () => {
    const h = await makeHarness({ replies: { orchestrator: [ROUTE] } });
    const id = await h.engine.commands.start(h.rt.name, "tidy the docs", { pipeline: "intake" });
    await h.settle();
    await h.settle();
    await h.settle();
    const child = h.engine.store.quests.all().find((q) => q.id !== id);
    expect(child?.pipeline).toBe("general");
    expect(child?.prompt).toBe("tidy the docs folder");
    expect(h.engine.store.links.callParents(child?.id ?? "")).toEqual([id]);
    expect(h.engine.store.links.children(id, "spawn")).toEqual([]);
    expect(h.engine.store.quests.must(child?.id ?? "").completed).toBe(1);
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("cleared");
    expect(h.engine.store.outputs.all(id)["dispatch"]?.["questId"]).toBe(child?.id);
    expect(h.engine.store.outputs.all(id)["route"]).toEqual({
      pipeline: "general",
      title: "tidy docs",
      prompt: "tidy the docs folder",
      facts: {},
    });
  });

  it("grills first when the request is unclear, then routes on the answers", async () => {
    const h = await makeHarness({ replies: { orchestrator: ["QUESTIONS:\n1. Which docs?\nRecommended: all", ROUTE] } });
    const id = await h.engine.commands.start(h.rt.name, "clean things up", { pipeline: "intake" });
    await h.settle();
    expect(h.engine.queries.view(h.engine.store.quests.must(id)).status).toBe("awaiting_answers");
    expect(h.engine.store.quests.all()).toHaveLength(1);
    await h.engine.commands.decide(id, "accept");
    await h.settle();
    await h.settle();
    expect(h.engine.store.quests.all().some((q) => q.pipeline === "general")).toBe(true);
  });

  it("fails the intake when the orchestrator names an unknown pipeline", async () => {
    const bad = 'ROUTE: {"pipeline":"nope","title":"t","prompt":"p"}';
    const h = await makeHarness({ replies: { orchestrator: [bad, bad, bad] } });
    const id = await h.engine.commands.start(h.rt.name, "x", { pipeline: "intake" });
    await h.settle();
    expect(h.engine.store.quests.must(id).needs_human_reason).toContain("unknown pipeline nope");
    expect(h.engine.store.quests.all()).toHaveLength(1);
  });
});
