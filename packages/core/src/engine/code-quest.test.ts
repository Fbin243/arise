import { describe, expect, it } from "bun:test";
import { parseConfig } from "../config.js";
import { makeFakePorts } from "../fakes.js";
import { Lifecycle, displayOf } from "../lifecycle.js";
import { Pipeline } from "../pipeline.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { stepFactsOf } from "../step-facts.js";
import { Store } from "../store.js";

describe("shipped code-quest pipeline", () => {
  it("runs from plan to merge with green CI", async () => {
    const registries = loadRegistries(standardLayers(null, null));
    const store = new Store();
    const life = new Lifecycle(store);
    const fake = makeFakePorts();
    const config = parseConfig("plan:\n  mode: direct\n");
    const engine = new Pipeline({ store, life, ports: fake.ports, config, stopFileExists: () => false, registries });
    const questId = life.createQuest(store.addRepo("/repo", "repo"), "add a feature", "code-quest");
    await engine.run(questId);
    expect(store.mustQuest(questId).stage).toBe("ci_wait");
    expect(displayOf(store, questId)).not.toBe("cleared");
    fake.pr.ciState = "success";
    await engine.advance(questId);
    const rows = store.steps(questId);
    const def = engine.definition(questId);
    expect(def.steps.map((s) => s.id)).toEqual(["plan", "implement", "verify", "review", "pr", "ci", "merge"]);
    expect(rows.map((r) => r.status).every((s) => s === "success")).toBe(true);
    expect(rows.length).toBe(def.steps.length);
    expect(fake.calls).toContain("vcs:merge");
    expect(displayOf(store, questId)).toBe("cleared");
    expect(stepFactsOf(def.steps, rows).stepsComplete).toBe(true);
  });
});
