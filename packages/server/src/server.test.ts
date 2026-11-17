import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { createFakeTranscript, type TranscriptSession } from "@arise/core";
import { ChangeBroadcaster } from "./cdc.js";
import { ActivityHub } from "./activity.js";
import { createControl } from "./host.js";
import { setup } from "./test-support.js";
import { isAllowedOrigin, defaultOrigins } from "./origin.js";
import { parseEnv } from "./paths.js";

describe("origin", () => {
  it("allows missing and listed origins only", () => {
    expect(isAllowedOrigin(undefined, defaultOrigins(1))).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:1", defaultOrigins(1))).toBe(true);
    expect(isAllowedOrigin("https://evil.test", defaultOrigins(1))).toBe(false);
  });
  it("parses env files", () => {
    expect(parseEnv('A=1\n# c\nB="two"\n')).toEqual({ A: "1", B: "two" });
  });
});

describe("api", () => {
  it("lists and overrides models", async () => {
    const { app } = setup();
    const post = (body: unknown) =>
      app.request("/api/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post({ agent: "planner", model: "openai/none" })).status).toBe(500);
    expect((await post({ agent: "nobody", model: "anthropic/claude-haiku-5-5" })).status).toBe(500);
    expect((await post({ agent: "all", model: "anthropic/claude-haiku-5-5" })).status).toBe(200);
    const view = (await (await app.request("/api/models")).json()) as { settings: { model: string; overridden: boolean }[] };
    expect(view.settings[0]).toMatchObject({ model: "anthropic/claude-haiku-5-5", overridden: true });
    await app.request("/api/models/reset", { method: "POST" });
    const after = (await (await app.request("/api/models")).json()) as { settings: { model: string; overridden: boolean }[] };
    expect(after.settings[0]).toMatchObject({ model: "anthropic/claude-opus-5-5", overridden: false });
  });

  it("rejects foreign origins", async () => {
    const { app } = setup();
    const r = await app.request("/api/quests", { headers: { origin: "https://evil.test" } });
    expect(r.status).toBe(403);
  });

  it("creates a quest, parks it on the approval step and exposes detail", async () => {
    const { app, rt, engine } = setup();
    const r = await app.request("/api/quests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo: rt.name, prompt: "add feature", facts: { "note.mode": "x" } }),
    });
    expect(r.status).toBe(200);
    const { id } = (await r.json()) as { id: string };
    await rt.dispatcher.idle();
    const waiting = (await (await app.request(`/api/quests/${id}`)).json()) as {
      status: string;
      lane: string;
      facts: Record<string, unknown>;
      steps: { id: string; status: string }[];
    };
    expect(waiting.status).toBe("awaiting_approval");
    expect(waiting.lane).toBe("needs_you");
    expect(waiting.facts).toEqual({ "note.mode": "x" });
    expect(waiting.steps.map((s) => s.status)).toEqual(["success", "wait", "pending"]);
    const bad = await app.request(`/api/quests/${id}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "x" }),
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await app.request(`/api/quests/${id}/approve`, { method: "POST" })).status).toBe(200);
    await rt.dispatcher.idle();
    const detail = (await (await app.request(`/api/quests/${id}`)).json()) as { stage: string; events: unknown[]; lane: string };
    expect(detail.stage).toBe("done");
    expect(detail.lane).toBe("cleared");
    expect(detail.events.length).toBeGreaterThan(3);
    const list = (await (await app.request("/api/quests")).json()) as unknown[];
    expect(list).toHaveLength(1);
    expect(engine.view(engine.store.mustQuest(id)).lane).toBe("cleared");
  });

  it("steering a quest emits a steer event", async () => {
    const { app, rt, engine } = setup();
    const { id } = (await (
      await app.request("/api/quests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repo: rt.name, prompt: "x" }),
      })
    ).json()) as { id: string };
    await rt.dispatcher.idle();
    const r = await app.request(`/api/quests/${id}/steer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "left" }),
    });
    expect(r.status).toBe(200);
    expect(engine.store.recentEvents(5)[0]).toMatchObject({ name: "quest.steer", payload: { quest: id, text: "left" } });
  });

  it("stop writes STOP file and resume removes it", async () => {
    const { app } = setup();
    await app.request("/api/stop", { method: "POST" });
    expect(((await (await app.request("/api/health")).json()) as { stop: boolean }).stop).toBe(true);
    await app.request("/api/resume", { method: "POST" });
    expect(((await (await app.request("/api/health")).json()) as { stop: boolean }).stop).toBe(false);
  });

  it("returns 404 for unknown quest", async () => {
    const { app } = setup();
    expect((await app.request("/api/quests/nope")).status).toBe(404);
  });
});

describe("transcript api", () => {
  const session: TranscriptSession = {
    sessionId: "s1",
    agent: "bellion",
    title: "bellion:abc",
    created: 1,
    cost: 0.5,
    entries: [{ kind: "text", ts: 2, text: "hello", truncated: false }],
  };

  it("returns sessions from the port using the stored session ids", async () => {
    const fake = createFakeTranscript([session]);
    const ctx = setup({}, fake.port);
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    ctx.engine.life.setWorkspace(id, "/wt/x", "run-1");
    ctx.engine.store.setFact(id, "session.plan", "plan-1");
    const r = await ctx.app.request(`/api/quests/${id}/transcript`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ sessions: [session] });
    expect(fake.calls).toEqual([{ questId: id, known: ["run-1", "plan-1"] }]);
  });

  it("omits missing session ids", async () => {
    const fake = createFakeTranscript();
    const ctx = setup({}, fake.port);
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    const r = await ctx.app.request(`/api/quests/${id}/transcript`);
    expect(await r.json()).toEqual({ sessions: [] });
    expect(fake.calls[0]?.known).toEqual([]);
  });

  it("returns 404 for an unknown quest", async () => {
    const ctx = setup({}, createFakeTranscript().port);
    expect((await ctx.app.request("/api/quests/nope/transcript")).status).toBe(404);
  });

  it("returns 503 when no port is configured", async () => {
    const ctx = setup();
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    const r = await ctx.app.request(`/api/quests/${id}/transcript`);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "transcript unavailable" });
  });

  it("returns 502 when the port fails", async () => {
    const ctx = setup({}, { transcript: () => Promise.reject(new Error("host down")) });
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    const r = await ctx.app.request(`/api/quests/${id}/transcript`);
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "host down" });
  });
});

describe("worktree switching", () => {
  const WT = [
    { dir: "/wt/proj/arise_one", branch: "arise/one", head: "1" },
    { dir: "/wt/proj/arise_two", branch: "arise/two", head: "2" },
    { dir: "/wt/proj/arise_three", branch: "arise/three", head: "3" },
    { dir: "/wt/proj/arise_base", branch: "main", head: "4" },
  ];
  const post = (app: ReturnType<typeof setup>["app"], id: string, body: unknown) =>
    app.request(`/api/quests/${id}/worktree`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  function questOn(ctx: ReturnType<typeof setup>, dir: string, session?: string) {
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    ctx.engine.life.setWorkspace(id, dir, session);
    return id;
  }

  it("lists worktrees with current and usedBy markers", async () => {
    const ctx = setup({ worktrees: WT });
    const mine = questOn(ctx, "/wt/proj/arise_one");
    const other = questOn(ctx, "/wt/proj/arise_two");
    const list = (await (await ctx.app.request(`/api/quests/${mine}/worktrees`)).json()) as {
      dir: string;
      current: boolean;
      usedBy: string | null;
    }[];
    expect(list.find((w) => w.dir === "/wt/proj/arise_one")).toMatchObject({ current: true, usedBy: null });
    expect(list.find((w) => w.dir === "/wt/proj/arise_two")).toMatchObject({ current: false, usedBy: other });
    expect(list.find((w) => w.dir === "/wt/proj/arise_three")).toMatchObject({ current: false, usedBy: null });
  });

  it("ignores terminated quests when computing usedBy", async () => {
    const ctx = setup({ worktrees: WT });
    const mine = questOn(ctx, "/wt/proj/arise_one");
    const other = questOn(ctx, "/wt/proj/arise_two");
    ctx.engine.life.terminate(other, "x");
    const list = await ctx.engine.worktrees(mine);
    expect(list.find((w) => w.dir === "/wt/proj/arise_two")?.usedBy).toBeNull();
  });

  it("requires a target", async () => {
    const ctx = setup({ worktrees: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    expect((await post(ctx.app, id, {})).status).toBe(400);
  });

  it("switches an idle clean quest", async () => {
    const ctx = setup({ worktrees: WT });
    const id = questOn(ctx, "/wt/proj/arise_one", "s1");
    const r = await post(ctx.app, id, { target: "arise/three" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, worktree: "/wt/proj/arise_three", branch: "arise/three" });
    const q = ctx.engine.store.mustQuest(id);
    expect(q).toMatchObject({ worktree: "/wt/proj/arise_three", branch: "arise/three", session_id: null, needs_human: 0 });
    expect(ctx.engine.view(q).worktree).toBe("/wt/proj/arise_three");
  });

  it("refuses with 422 for the base branch, used worktrees and the current one", async () => {
    const ctx = setup({ worktrees: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    questOn(ctx, "/wt/proj/arise_two");
    for (const target of ["arise_base", "arise_two", "arise_one", "missing"]) {
      const r = await post(ctx.app, id, { target, confirm: true });
      expect(r.status).toBe(422);
      expect(((await r.json()) as { error: string }).error).not.toBe("");
    }
  });

  it("refuses quests that already pushed", async () => {
    const ctx = setup({ worktrees: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    ctx.engine.life.markPushed(id);
    expect((await post(ctx.app, id, { target: "arise_three", confirm: true })).status).toBe(422);
  });

  it("asks for confirmation when dirty, then switches on confirm", async () => {
    const ctx = setup({ worktrees: WT, dirty: ["/wt/proj/arise_one"] });
    const id = questOn(ctx, "/wt/proj/arise_one");
    const first = await post(ctx.app, id, { target: "arise_three" });
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({ needsConfirm: true, reasons: ["current worktree has uncommitted changes"] });
    expect(ctx.engine.store.mustQuest(id).worktree).toBe("/wt/proj/arise_one");
    expect((await post(ctx.app, id, { target: "arise_three", confirm: true })).status).toBe(200);
    expect(ctx.engine.store.mustQuest(id).worktree).toBe("/wt/proj/arise_three");
  });

  it("aborts the agent and parks a running quest as needs human once confirmed", async () => {
    const ctx = setup({ worktrees: WT });
    const aborted: string[] = [];
    ctx.fake.ports.runtime.abort = (sessionId) => {
      aborted.push(sessionId);
      return Promise.reject(new Error("gone"));
    };
    const id = questOn(ctx, "/wt/proj/arise_one", "sess-1");
    ctx.engine.life.setActivity(id, "active");
    expect((await post(ctx.app, id, { target: "arise_three" })).status).toBe(409);
    expect(aborted).toEqual([]);
    expect((await post(ctx.app, id, { target: "arise_three", confirm: true })).status).toBe(200);
    expect(aborted).toEqual(["sess-1"]);
    const q = ctx.engine.store.mustQuest(id);
    expect(q).toMatchObject({ needs_human: 1, needs_human_reason: "worktree switched", session_id: null });
  });

  it("does not abort when a running quest has no session", async () => {
    const ctx = setup({ worktrees: WT });
    let calls = 0;
    ctx.fake.ports.runtime.abort = () => {
      calls += 1;
      return Promise.resolve();
    };
    const id = questOn(ctx, "/wt/proj/arise_one");
    ctx.engine.life.setActivity(id, "active");
    await ctx.engine.switchWorktree(id, "arise_three", true);
    expect(calls).toBe(0);
    expect(ctx.engine.store.mustQuest(id).needs_human_reason).toBe("worktree switched");
  });

  it("exposes control text through the host", async () => {
    const ctx = setup({ worktrees: WT, dirty: ["/wt/proj/arise_one"] });
    const id = questOn(ctx, "/wt/proj/arise_one");
    const control = createControl(ctx.engine, join(ctx.dir, "STOP"), new ActivityHub());
    const text = await control.worktrees(id.slice(0, 8));
    expect(text).toContain("1. * arise_one (arise/one)");
    const ask = await control.switchWorktree(id.slice(0, 8), "arise_three", false);
    expect(ask.needsConfirm).toBe(true);
    expect(ask.text).toContain("uncommitted");
    const refused = await control.switchWorktree(id.slice(0, 8), "arise_base", true);
    expect(refused).toEqual({ text: "refused: target is the base branch main", needsConfirm: false });
    const done = await control.switchWorktree(id.slice(0, 8), "arise_three", true);
    expect(done.needsConfirm).toBe(false);
    expect(done.text).toContain("/wt/proj/arise_three");
    await expect(control.worktrees("zzzzzzzz")).rejects.toThrow("unknown quest");
  });
});

describe("cdc", () => {
  it("broadcasts new changes once", async () => {
    const { engine, rt } = setup();
    const cdc = new ChangeBroadcaster(engine.store);
    const seen: number[] = [];
    cdc.subscribe((c) => seen.push(c.length));
    await engine.quest(rt.name, "x");
    cdc.tick();
    cdc.tick();
    expect(seen).toHaveLength(1);
  });
});
