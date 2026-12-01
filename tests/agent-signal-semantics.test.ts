import { expect, test } from "bun:test";
import { semanticsFixture, semanticWrite, type SemanticsFixture } from "./fixtures/agent-semantics.js";
import { completedWorkflow } from "./fixtures/agent-workflow.js";

async function awaitingApproval(ctx: SemanticsFixture, id: string) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const detail = await ctx.data("arise_quest_get", { id });
    if (detail["status"] === "awaiting_approval") return detail;
    await Bun.sleep(25);
  }
  throw new Error("Signal fixture did not reach approval");
}

test("all four native signal discriminants obey lifecycle semantics and contradictory payloads fail before consent", async () => {
  const ctx = await semanticsFixture();
  try {
    await semanticWrite(ctx, "arise_registry_save", "registry_pipelines_save", {
      kind: "pipelines",
      id: "signal-fixture",
      scope: "user",
      value: {
        steps: [
          { id: "gate", uses: "approval", with: { message: "Fixture gate" } },
          { id: "record", uses: "facts.set", needs: ["gate"], with: { values: { approved: true } } },
        ],
      },
    });
    const accepted = await semanticWrite(ctx, "arise_request_submit", "request_submit", {
      text: "signal fixture",
      source: "fixture",
      pipeline: "signal-fixture",
    });
    const id = accepted["id"];
    if (typeof id !== "string") throw new Error("Missing signal quest");
    expect(await awaitingApproval(ctx, id)).toMatchObject({ status: "awaiting_approval", costUsd: 0, sessions: [] });
    const before = { calls: ctx.calls.length, approvals: ctx.approvals.length };
    for (const signal of [
      { kind: "resume", text: "contradiction" },
      { kind: "message", reason: "contradiction" },
      { kind: "decide", choice: "approve", quest: "different" },
      { kind: "stop", choice: "approve" },
    ])
      expect((await ctx.client.callTool({ name: "arise_quest_signal", arguments: { id, signal } })).isError).toBe(true);
    expect({ calls: ctx.calls.length, approvals: ctx.approvals.length }).toEqual(before);
    const message = { id, signal: { kind: "message", text: "not an approval", quest: id } };
    ctx.allow("quest_signal", message);
    expect((await ctx.client.callTool({ name: "arise_quest_signal", arguments: message })).isError).toBe(true);
    expect(await ctx.data("arise_quest_get", { id })).toMatchObject({ status: "awaiting_approval" });
    expect(await semanticWrite(ctx, "arise_quest_pause", "quest_pause", { id, reason: "fixture pause" })).toMatchObject({ ok: true });
    expect(await ctx.data("arise_quest_get", { id })).toMatchObject({ status: "paused" });
    expect(await semanticWrite(ctx, "arise_quest_signal", "quest_signal", { id, signal: { kind: "resume", quest: id } })).toMatchObject({
      ok: true,
    });
    expect(await awaitingApproval(ctx, id)).toMatchObject({ status: "awaiting_approval" });
    expect(
      await semanticWrite(ctx, "arise_quest_signal", "quest_signal", {
        id,
        signal: { kind: "decide", choice: "approve", note: "", quest: id },
      }),
    ).toMatchObject({ ok: true });
    expect(await completedWorkflow(ctx.client, id)).toMatchObject({
      status: "cleared",
      facts: { approved: true },
      sessions: [],
      costUsd: 0,
    });
    const second = await semanticWrite(ctx, "arise_request_submit", "request_submit", {
      text: "stop fixture",
      source: "fixture",
      pipeline: "signal-fixture",
    });
    const stopId = second["id"];
    if (typeof stopId !== "string") throw new Error("Missing stop quest");
    await awaitingApproval(ctx, stopId);
    expect(
      await semanticWrite(ctx, "arise_quest_signal", "quest_signal", { id: stopId, signal: { kind: "stop", reason: "", quest: stopId } }),
    ).toMatchObject({ ok: true });
    expect(await ctx.data("arise_quest_get", { id: stopId })).toMatchObject({ status: "terminated" });
  } finally {
    await ctx.close();
  }
}, 30000);
