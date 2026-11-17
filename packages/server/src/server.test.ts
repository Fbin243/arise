import { describe, expect, it } from "bun:test";
import { sign } from "@octokit/webhooks-methods";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFakeTranscript,
  makeFakePorts,
  type AccountsPort,
  type FakeOptions,
  type TranscriptPort,
  type TranscriptSession,
} from "@arise/core";
import { Engine } from "./engine.js";
import { ChangeBroadcaster } from "./cdc.js";
import { ActivityHub } from "./activity.js";
import { createApp } from "./http.js";
import { createControl } from "./host.js";
import { handleWebhook } from "./webhooks.js";
import { isAllowedOrigin, defaultOrigins } from "./origin.js";
import { parseEnv } from "./paths.js";
import { createAccountsHost, ModelOverrides } from "./model-overrides.js";

const fakeAccounts: AccountsPort = {
  models: () => Promise.resolve([{ ref: "anthropic/claude-haiku-5-5", provider: "anthropic", name: "Haiku" }]),
  providers: () => Promise.resolve([{ id: "anthropic", name: "Anthropic", connected: true, methods: [] }]),
  connectKey: () => Promise.resolve(),
  startOauth: () => Promise.resolve({ attemptId: "a1", url: "https://x.test", instructions: "", needsCode: false }),
  oauthStatus: () => Promise.resolve({ status: "pending" }),
  completeOauth: () => Promise.resolve(),
};

function setup(opts: FakeOptions = {}, transcript?: TranscriptPort) {
  const dir = mkdtempSync(join(tmpdir(), "arise-srv-"));
  const repo = join(dir, "proj");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  writeFileSync(join(repo, ".arise", "config.yaml"), "verify:\n  commands:\n    - name: t\n      run: echo ok\n");
  const fake = makeFakePorts(opts);
  const engine = new Engine({ dbPath: ":memory:", ports: fake.ports, stopFile: join(dir, "STOP") });
  const rt = engine.registerRepo(repo);
  const cdc = new ChangeBroadcaster(engine.store);
  const webhook = {
    engine,
    secret: "s3cret",
    triggerLabel: "agent:ready",
    resolveLocalPath: (f: string) => (f === "o/proj" ? repo : undefined),
  };
  const app = createApp({
    engine,
    accounts: createAccountsHost(fakeAccounts, new ModelOverrides(join(dir, "models.json")), () => ({
      planner: { role: "planner", model: "anthropic/claude-opus-5-5" },
    })),
    cdc,
    activity: new ActivityHub(),
    allowedOrigins: defaultOrigins(7777),
    stopFile: join(dir, "STOP"),
    webhook,
    ...(transcript === undefined ? {} : { transcript }),
  });
  return { engine, rt, repo, app, webhook, fake, dir };
}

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

  it("creates a quest, runs it and exposes detail", async () => {
    const { app, rt, engine } = setup();
    const r = await app.request("/api/quests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo: rt.name, prompt: "add feature" }),
    });
    expect(r.status).toBe(200);
    const { id } = (await r.json()) as { id: string };
    await rt.dispatcher.idle();
    const waiting = (await (await app.request(`/api/quests/${id}`)).json()) as { status: string; planText: string };
    expect(waiting.status).toBe("awaiting_plan");
    expect(waiting.planText).toContain("planner done");
    const bad = await app.request(`/api/quests/${id}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "x" }),
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await app.request(`/api/quests/${id}/approve`, { method: "POST" })).status).toBe(200);
    await rt.dispatcher.idle();
    const detail = (await (await app.request(`/api/quests/${id}`)).json()) as { stage: string; events: unknown[]; lane: string };
    expect(detail.stage).toBe("ci_wait");
    expect(detail.events.length).toBeGreaterThan(3);
    const list = (await (await app.request("/api/quests")).json()) as unknown[];
    expect(list).toHaveLength(1);
    expect(engine.view(engine.store.mustQuest(id)).lane).toBe("in_review");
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
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work");
    ctx.engine.life.setWorkspace(id, "/wt/x", "run-1");
    ctx.engine.life.setPlanSession(id, "plan-1");
    const r = await ctx.app.request(`/api/quests/${id}/transcript`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ sessions: [session] });
    expect(fake.calls).toEqual([{ questId: id, known: ["run-1", "plan-1"] }]);
  });

  it("omits missing session ids", async () => {
    const fake = createFakeTranscript();
    const ctx = setup({}, fake.port);
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work");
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
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work");
    const r = await ctx.app.request(`/api/quests/${id}/transcript`);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "transcript unavailable" });
  });

  it("returns 502 when the port fails", async () => {
    const ctx = setup({}, { transcript: () => Promise.reject(new Error("host down")) });
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work");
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
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work");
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

  it("refuses quests that already have a PR", async () => {
    const ctx = setup({ worktrees: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    ctx.engine.life.recordPr(id, { ...ctx.fake.pr, ciState: "none", approved: false });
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

describe("webhooks", () => {
  it("rejects bad signatures", async () => {
    const { webhook } = setup();
    const r = await handleWebhook(webhook, { event: "ping", delivery: "d1", signature: "sha256=bad" }, "{}");
    expect(r.status).toBe(401);
  });

  it("dedupes deliveries", async () => {
    const { webhook } = setup();
    const raw = JSON.stringify({ repository: { full_name: "o/proj" } });
    const signature = await sign("s3cret", raw);
    const first = await handleWebhook(webhook, { event: "ping", delivery: "d2", signature }, raw);
    const second = await handleWebhook(webhook, { event: "ping", delivery: "d2", signature }, raw);
    expect(first.body).toBe("ignored");
    expect(second.body).toBe("duplicate");
  });

  it("starts a quest when the trigger label is applied", async () => {
    const { webhook, engine, rt } = setup();
    const raw = JSON.stringify({
      action: "labeled",
      label: { name: "agent:ready" },
      repository: { full_name: "o/proj" },
      issue: { number: 4, title: "Fix thing", body: "details" },
    });
    const signature = await sign("s3cret", raw);
    const r = await handleWebhook(webhook, { event: "issues", delivery: "d3", signature }, raw);
    expect(r.status).toBe(200);
    await rt.dispatcher.idle();
    expect(engine.list()).toHaveLength(1);
    expect(engine.list()[0]!.title).toBe("Fix thing");
  });

  it("ignores unregistered repos", async () => {
    const { webhook } = setup();
    const raw = JSON.stringify({ repository: { full_name: "x/y" } });
    const signature = await sign("s3cret", raw);
    expect((await handleWebhook(webhook, { event: "issues", delivery: "d4", signature }, raw)).status).toBe(202);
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
