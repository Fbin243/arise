import { describe, expect, it } from "bun:test";
import { setup } from "./test-support.js";

const GATED = [
  "id: gated",
  "steps:",
  "  - id: build",
  "    uses: agent",
  "    with:",
  "      prompt: build {{title}}",
  "      agent: worker",
  "  - id: gate",
  "    needs:",
  "      - build",
  "    uses: approval",
  "    with:",
  "      message: ship?",
  "    on:",
  "      revise:",
  "        goto: build",
  '        prompt: "change: {{detail}}"',
  "  - id: done",
  "    needs:",
  "      - gate",
  "    uses: channel.send",
  "    with:",
  "      message: shipped",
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
