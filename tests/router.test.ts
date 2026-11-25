import { describe, expect, it } from "bun:test";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { makeHarness } from "./harness.js";

const ROUTE = 'ROUTE: {"pipeline":"general","title":"tidy docs","prompt":"tidy the docs folder","confidence":0.9}';

async function setup(replies: string[], options: Record<string, unknown> = {}, mode?: "interactive" | "autonomous") {
  const routes = { pipelines: ["general"], mode: "{{ event.mode }}", ...options };
  const h = await makeHarness({
    replies: { router: replies },
    config: `routes:\n  - pipeline: router\n    with: ${JSON.stringify(routes)}\n  - else: reject\n`,
  });
  const root = join(import.meta.dir, "../examples/packs/general");
  for (const folder of ["agents", "pipelines"]) cpSync(join(root, folder), join(h.repo, ".arise", folder), { recursive: true });
  h.engine.reloadAll();
  const accepted = await h.engine.requests.submit({
    text: "tidy the docs",
    source: "telegram",
    repo: h.rt.name,
    facts: { "plan.mode": "direct" },
    ...(mode === undefined ? {} : { mode }),
  });
  if (!accepted.ok) throw new Error(accepted.error);
  return { ...h, id: accepted.id, accepted };
}

describe("router", () => {
  it("calls only the allowed pipeline and preserves origin facts and confidence on the child", async () => {
    const h = await setup([ROUTE]);
    expect(h.accepted).toMatchObject({ pipeline: "router", route: { by: "static", rule: "0" } });
    expect(h.engine.store.facts.all(h.id)).toMatchObject({ "route.with": { mode: "interactive", pipelines: ["general"] } });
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
  it("fails closed when the request itself is autonomous", async () => {
    const h = await setup(["QUESTIONS:\n1. Which docs?\nA) All\nB) Some\nRecommended: A"], {}, "autonomous");
    await h.settle();
    expect(h.engine.store.quests.must(h.id).needs_human_reason).toContain("questions are disabled or the question budget is exhausted");
    expect(h.engine.store.facts.all(h.id)["router.mode"]).toBeUndefined();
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
