import { describe, expect, it } from "bun:test";
import { dispatchQuest } from "../packages/builtins/src/intake/index.js";
import { DISPATCH_EVENT } from "../packages/builtins/src/intake/route-action.js";
import { type HarnessOptions, makeHarness } from "./harness.js";

const ROUTE = 'ROUTE: {"pipeline":"general","title":"tidy docs","prompt":"tidy the docs folder"}';

async function intakeHarness(opts: HarnessOptions) {
  const h = await makeHarness(opts);
  const failures: string[] = [];
  const dispatched = new Set<string>();
  h.engine.bus.on(DISPATCH_EVENT, (event) => {
    if (dispatched.has(event.id)) return;
    dispatched.add(event.id);
    void dispatchQuest(
      {
        quest: async (prompt, o) => {
          const id = await h.engine.quest(o.repo ?? h.rt.name, prompt, {
            ...(o.pipeline === undefined ? {} : { pipeline: o.pipeline }),
            ...(o.facts === undefined ? {} : { facts: o.facts }),
            ...(o.parent === undefined ? {} : { parent: o.parent }),
          });
          return `quest ${id}`;
        },
        questEvent: (id, kind, detail) => h.engine.life.event(id, kind, detail),
        notify: async (e) => {
          failures.push(e.text);
        },
      },
      event,
    );
  });
  return { ...h, failures };
}

describe("intake orchestrator", () => {
  it("routes a clear request to the chosen pipeline as a child quest", async () => {
    const h = await intakeHarness({ replies: { orchestrator: [ROUTE] } });
    const id = await h.engine.quest(h.rt.name, "tidy the docs", { pipeline: "intake" });
    await h.settle();
    await h.settle();
    expect(h.engine.view(h.engine.store.quests.must(id)).status).toBe("cleared");
    const child = h.engine.store.quests.all().find((q) => q.id !== id);
    expect(child?.pipeline).toBe("general");
    expect(h.engine.store.links.parents(child?.id ?? "", "spawn")).toEqual([id]);
    expect(h.engine.store.links.children(id, "spawn")).toEqual([child?.id ?? ""]);
  });

  it("grills first when the request is unclear, then routes on the answers", async () => {
    const h = await intakeHarness({ replies: { orchestrator: ["QUESTIONS:\n1. Which docs?\nRecommended: all", ROUTE] } });
    const id = await h.engine.quest(h.rt.name, "clean things up", { pipeline: "intake" });
    await h.settle();
    expect(h.engine.view(h.engine.store.quests.must(id)).status).toBe("awaiting_answers");
    expect(h.engine.store.quests.all()).toHaveLength(1);
    await h.engine.accept(id);
    await h.settle();
    await h.settle();
    expect(h.engine.store.quests.all().some((q) => q.pipeline === "general")).toBe(true);
  });

  it("fails the intake when the orchestrator names an unknown pipeline", async () => {
    const bad = 'ROUTE: {"pipeline":"nope","title":"t","prompt":"p"}';
    const h = await intakeHarness({ replies: { orchestrator: [bad, bad, bad] } });
    const id = await h.engine.quest(h.rt.name, "x", { pipeline: "intake" });
    await h.settle();
    expect(h.engine.store.quests.must(id).needs_human_reason).toContain("unknown pipeline nope");
    expect(h.engine.store.quests.all()).toHaveLength(1);
  });
});
