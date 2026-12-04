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

const RUNNING_SCRIPT = [
  "id: running-script",
  "steps:",
  "  - id: execute",
  "    uses: script",
  "    with: { run: hold.sh }",
  "  - id: after",
  "    needs: [execute]",
  "    uses: channel.send",
  "    with: { message: finished }",
].join("\n");

it("stops an active script without blocking the terminated quest", async () => {
  const { engine, rt, app, fake } = setup({}, undefined, { "pipelines/running-script.yaml": RUNNING_SCRIPT });
  const running = Promise.withResolvers<AbortSignal>();
  fake.ports.script.run = ({ signal }) => {
    if (signal === undefined) throw new Error("missing script abort signal");
    return new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve({ exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false }), {
        once: true,
      });
      running.resolve(signal);
    });
  };
  const id = await engine.commands.start(rt.name, "active script", { pipeline: "running-script" });
  const activeSignal = await running.promise;
  const path = `/api/quests/${id}`;
  expect(await (await app.request(path)).json()).toMatchObject({
    steps: [expect.objectContaining({ id: "execute", status: "running" }), expect.objectContaining({ id: "after", status: "pending" })],
  });
  expect((await app.request(`${path}/stop`, { method: "POST" })).status).toBe(200);
  await rt.dispatcher.idle();
  expect(activeSignal.aborted).toBe(true);
  expect(engine.store.stepState.list(id)).toEqual(
    expect.arrayContaining([expect.objectContaining({ stepId: "execute", state: "cancelled" })]),
  );
  const detail = await app.request(path);
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({
    status: "terminated",
    activity: "exited",
    needsHumanReason: null,
    steps: [expect.objectContaining({ id: "execute", status: "halted" }), expect.objectContaining({ id: "after", status: "pending" })],
  });
  expect(engine.store.questEvents.list(id)).not.toContainEqual(expect.objectContaining({ kind: "quest.blocked" }));
  expect(engine.store.events.bus(["quest.blocked"], 0)).toEqual([]);
  expect(fake.notes).not.toContainEqual(expect.objectContaining({ kind: "needs_human", questId: id }));
});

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
