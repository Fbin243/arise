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

async function started() {
  const ctx = setup({}, undefined, { "pipelines/gated.yaml": GATED });
  const id = await ctx.engine.commands.start(ctx.rt.name, "ticket", { pipeline: "gated" });
  await ctx.rt.dispatcher.idle();
  const send = (body: unknown) =>
    ctx.app.request(`/api/quests/${id}/signal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { ...ctx, id, send };
}

describe("POST /quests/:id/signal", () => {
  it("takes a message as feedback at a gate with a revise rule", async () => {
    const ctx = await started();
    expect((await ctx.send({ kind: "message", text: "split it" })).status).toBe(200);
    expect(ctx.fake.prompts.map((p) => p.prompt)).toEqual(["build ticket", "change: split it"]);
  });

  it("takes a decide approve as the approval", async () => {
    const ctx = await started();
    expect((await ctx.send({ kind: "decide", choice: "approve" })).status).toBe(200);
    expect(ctx.engine.store.quests.must(ctx.id).completed).toBe(1);
  });

  it("stops the quest on a stop signal", async () => {
    const ctx = await started();
    expect((await ctx.send({ kind: "stop", reason: "not needed" })).status).toBe(200);
    expect(ctx.engine.store.quests.must(ctx.id).terminated).toBe(1);
    expect(ctx.engine.store.questEvents.list(ctx.id).some((e) => e.kind === "terminated" && e.detail === "not needed")).toBe(true);
  });

  it("lifts a manual pause on a resume signal", async () => {
    const ctx = await started();
    ctx.engine.store.quests.patch(ctx.id, { needs_human: 0 });
    ctx.engine.commands.controls(ctx.id).pause(ctx.id);
    expect((await ctx.send({ kind: "resume" })).status).toBe(200);
    expect(ctx.engine.store.stepState.pause(ctx.id)).toBeUndefined();
  });

  it("rejects an unknown signal with a message", async () => {
    const ctx = await started();
    const res = await ctx.send({ kind: "approve" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("kind");
  });

  it("keeps the v1 reject route as a stop", async () => {
    const ctx = await started();
    expect((await ctx.app.request(`/api/quests/${ctx.id}/reject`, { method: "POST" })).status).toBe(200);
    const events = ctx.engine.store.questEvents.list(ctx.id);
    expect(events.some((e) => e.kind === "terminated" && e.detail === "rejected by human")).toBe(true);
  });

  it.each([["rejected by human"], [undefined]])("stops through the current route with reason %s", async (reason) => {
    const ctx = await started();
    const response = await ctx.app.request(`/api/quests/${ctx.id}/stop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(reason === undefined ? {} : { reason }),
    });
    expect(response.status).toBe(200);
    expect(ctx.engine.store.questEvents.list(ctx.id)).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "terminated", detail: reason ?? "stopped by human" })]),
    );
  });
});
