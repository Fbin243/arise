import { describe, expect, it } from "bun:test";
import { setup } from "./test-support.js";

const GATED = [
  "id: gated",
  "steps:",
  "  - { id: build, kind: agent, bot: worker, prompt: 'build {{title}}' }",
  "  - id: gate",
  "    kind: approval",
  "    needs: [build]",
  "    with: { text: 'ship?' }",
  "    on: { changes: { goto: build, prompt: 'change: {{detail}}' } }",
  "  - { id: done, kind: notify, needs: [gate], with: { text: shipped } }",
].join("\n");

describe("steering at an approval gate", () => {
  it("treats the text as feedback and loops back instead of emitting a steer event", async () => {
    const ctx = setup({}, undefined, { "pipelines/gated.yaml": GATED });
    const id = await ctx.engine.commands.start(ctx.rt.name, "ticket", { pipeline: "gated" });
    await ctx.rt.dispatcher.idle();
    await ctx.engine.commands.message(id, "split the change");
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["build ticket", "change: split the change"]);
    expect(ctx.engine.store.events.bus(["quest.steer"], 0)).toHaveLength(0);
    await ctx.engine.commands.decide(id, "approve");
    expect(ctx.engine.store.quests.must(id).completed).toBe(1);
  });
});
