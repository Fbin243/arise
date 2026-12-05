import { describe, expect, it } from "bun:test";
import { createFakeTranscript } from "@arise/core";
import type { TranscriptSession } from "@arise/sdk/ports";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { listWorktrees, switchWorktree } from "../app/worktrees.js";
import { setup } from "../app/test-support.js";
import { isAllowedOrigin, defaultOrigins } from "./origin.js";
import { parseEnv } from "../app/env.js";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStaticHandler } from "./static.js";

describe("origin", () => {
  it("allows missing and listed origins only", () => {
    expect(isAllowedOrigin(undefined, defaultOrigins(1))).toBe(false);
    expect(isAllowedOrigin(undefined, defaultOrigins(1), true)).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:1", defaultOrigins(1))).toBe(true);
    expect(isAllowedOrigin("https://evil.test", defaultOrigins(1))).toBe(false);
  });
  it("parses env files", () => {
    expect(parseEnv('A=1\n# c\nB="two"\n')).toEqual({ A: "1", B: "two" });
  });
});

describe("GET catch-all", () => {
  it("returns JSON for unknown API paths and preserves health and dashboard routing", async () => {
    const assets = mkdtempSync(join(tmpdir(), "arise-routing-"));
    try {
      const html = "<h1>Dashboard fixture</h1>";
      writeFileSync(join(assets, "index.html"), html);
      const { app } = setup({}, undefined, {}, { staticHandler: createStaticHandler(assets) });
      const jsonType = "application/json";
      const htmlType = "text/html; charset=utf-8";
      const expected = [
        { path: "/api/no-such-route", status: 404, contentType: jsonType, body: { error: "not found" } },
        { path: "/api/watchers/no-such-template", status: 404, contentType: jsonType, body: { error: "not found" } },
        { path: "/api/health", status: 200, contentType: jsonType, body: { ok: true } },
        { path: "/", status: 200, contentType: htmlType, body: html },
        { path: "/quests/dashboard-fixture", status: 200, contentType: htmlType, body: html },
      ];
      const responses = await Promise.all(
        expected.map(async ({ path }) => {
          const response = await app.request(path);
          const contentType = response.headers.get("content-type");
          const body = contentType === jsonType ? await response.json() : await response.text();
          return { path, status: response.status, contentType, body };
        }),
      );
      const head = await app.request("/api/no-such-route", { method: "HEAD" });
      expect({ status: head.status, contentType: head.headers.get("content-type"), body: await head.text() }).toEqual({
        status: 200,
        contentType: htmlType,
        body: "",
      });
      expect(responses).toEqual(expected);
    } finally {
      rmSync(assets, { recursive: true, force: true });
    }
  });

  it("returns a JSON 404 for unknown API paths without dashboard assets", async () => {
    const { app } = setup();
    const response = await app.request("/api/no-such-route");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({ error: "not found" });
  });
});

describe("api", () => {
  it("lists available models", async () => {
    const { app } = setup();
    const view = (await (await app.request("/api/models")).json()) as { available: { ref: string }[] };
    expect(view.available.length).toBeGreaterThan(0);
  });

  it("rejects foreign origins", async () => {
    const { app } = setup();
    const r = await app.request("/api/quests", { headers: { origin: "https://evil.test" } });
    expect(r.status).toBe(403);
  });

  it.each([
    ["/api/requests", "{", "Malformed JSON in request body"],
    ["/api/routes/test", "{", "Malformed JSON in request body"],
    ["/api/registry/validate", "{", "Malformed JSON in request body"],
    ["/api/requests", "{}", "text required; source required"],
    ["/api/routes/test", "{}", "text required; source required"],
    ["/api/registry/validate", '{"path":123}', "path: Invalid input: expected string, received number"],
  ])("returns 400 with the correct diagnostic for POST %s with body %s", async (path, body, error) => {
    const { app } = setup();
    const response = await app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 400, body: { error } });
  });

  it.each(["missing-checkout", "home/config.yaml/checkout"])("rejects missing repository path %s before registration", async (relative) => {
    const { app, dir, engine, rt } = setup();
    try {
      const path = join(dir, relative);
      const stored = engine.store.repos.all();
      const listed = await (await app.request("/api/repos")).json();
      const notifications: string[] = [];
      engine.onRepoAdded((added) => {
        notifications.push(added);
      });
      expect(stored).toMatchObject([{ id: rt.id }]);
      const response = await app.request("/api/repos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path }),
      });
      expect({
        status: response.status,
        body: await response.json(),
        listed: await (await app.request("/api/repos")).json(),
        stored: engine.store.repos.all(),
        notifications,
      }).toEqual({ status: 400, body: { error: `Repository path does not exist: ${path}` }, listed, stored, notifications: [] });
    } finally {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the API error handler for other repository path lookup failures", async () => {
    const { app, dir, engine } = setup();
    try {
      const path = join(dir, "loop");
      symlinkSync("loop", path);
      const response = await app.request("/api/repos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path }),
      });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: expect.stringContaining("ELOOP") });
    } finally {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates a quest, parks it on the approval step and exposes detail", async () => {
    const { app, rt, engine } = setup();
    const r = await app.request("/api/requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo: rt.name, text: "add feature", source: "http", facts: { "note.mode": "x" } }),
    });
    expect(r.status).toBe(201);
    const { id, route } = (await r.json()) as { id: string; route: { by: string; rule: string } };
    expect(route).toEqual({ by: "static", rule: "0" });
    await rt.dispatcher.idle();
    const waiting = (await (await app.request(`/api/quests/${id}`)).json()) as {
      status: string;
      lane: string;
      facts: Record<string, unknown>;
      steps: { id: string; status: string }[];
    };
    expect(waiting.status).toBe("awaiting_approval");
    expect(waiting.lane).toBe("needs_you");
    expect(waiting.facts).toMatchObject({ "note.mode": "x", route: { by: "static", rule: "0" }, "route.with": {} });
    expect(waiting.steps.map((s) => s.status)).toEqual(["success", "wait", "pending"]);
    const bad = await app.request(`/api/quests/${id}/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ choice: "answer", note: "x" }),
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(
      (
        await app.request(`/api/quests/${id}/decide`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ choice: "approve" }),
        })
      ).status,
    ).toBe(200);
    await rt.dispatcher.idle();
    const detail = (await (await app.request(`/api/quests/${id}`)).json()) as { stage: string; events: unknown[]; lane: string };
    expect(detail.stage).toBe("done");
    expect(detail.lane).toBe("done");
    expect(detail.events.length).toBeGreaterThan(3);
    const list = (await (await app.request("/api/quests")).json()) as unknown[];
    expect(list).toHaveLength(1);
    expect(engine.queries.view(engine.store.quests.must(id)).lane).toBe("done");
  });

  it("steering a quest emits a steer event", async () => {
    const { app, rt, engine } = setup();
    const { id } = (await (
      await app.request("/api/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repo: rt.name, text: "x", source: "http" }),
      })
    ).json()) as { id: string };
    await rt.dispatcher.idle();
    const r = await app.request(`/api/quests/${id}/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "left" }),
    });
    expect(r.status).toBe(200);
    expect(engine.store.events.recent(5)[0]).toMatchObject({ name: "quest.steer", payload: { quest: id, text: "left" } });
  });

  it("stop writes STOP file and resume removes it", async () => {
    const { app, engine } = setup();
    await app.request("/api/stop", { method: "POST" });
    expect(existsSync(engine.stopFile)).toBe(true);
    await app.request("/api/resume", { method: "POST" });
    expect(existsSync(engine.stopFile)).toBe(false);
  });

  it("returns 404 for unknown quest", async () => {
    const { app } = setup();
    expect((await app.request("/api/quests/nope")).status).toBe(404);
  });

  it.each([
    ["stop", { reason: "no longer needed" }],
    ["pause", {}],
    ["unpause", undefined],
    ["restart", { fromStart: false }],
    ["interrupt", {}],
    ["steps/build/retry", undefined],
    ["message", { text: "continue" }],
    ["decide", { choice: "approve" }],
  ])("returns 404 for %s on a missing quest", async (control, body) => {
    const { app } = setup();
    for (const id of ["12d3660e-8dbb-4a8e-996b-44e7ddd5ba82", "e3aaecca-4f17-44ea-aa21-523e1164d145"]) {
      const response = await app.request(`/api/quests/${id}/${control}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: `unknown quest ${id}` });
    }
  });

  it.each([
    ["stop", { reason: false }, "reason"],
    ["pause", { reason: false }, "reason"],
    ["restart", { fromStart: "yes" }, "fromStart"],
    ["interrupt", { reason: false }, "reason"],
    ["message", { text: "" }, "text"],
    ["decide", {}, "choice"],
  ])("validates the %s body before checking for a missing quest", async (control, body, field) => {
    const { app } = setup();
    const response = await app.request(`/api/quests/12d3660e-8dbb-4a8e-996b-44e7ddd5ba82/${control}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.stringContaining(field) });
  });

  it.each(["approve", "reject", "answer", "feedback", "steer", "resume", "retry"])(
    "returns 404 for the removed %s route",
    async (alias) => {
      const { app, engine, rt } = setup();
      const id = await engine.commands.start(rt.name, "work", { pipeline: "simple" });
      await rt.dispatcher.idle();
      const response = await app.request(`/api/quests/${id}/${alias}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "guidance", fromStart: true }),
      });
      expect(response.status).toBe(404);
      expect(engine.store.quests.must(id).terminated).toBe(0);
    },
  );
});

describe("quest activity api", () => {
  const missingId = "12d3660e-8dbb-4a8e-996b-44e7ddd5ba82";

  it("returns a structured 404 for a missing quest", async () => {
    const { app } = setup();
    const response = await app.request(`/api/quests/${missingId}/activity`);
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 404,
      body: { error: "quest not found", code: "QUEST_NOT_FOUND" },
    });
  });

  it.each([0, 201])("rejects limit %i before checking for a missing quest", async (limit) => {
    const { app } = setup();
    const response = await app.request(`/api/quests/${missingId}/activity?limit=${limit}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.stringContaining("limit") });
  });

  it("returns an empty array for a stored quest without activity", async () => {
    const { app, engine, rt } = setup();
    const id = engine.life.createQuest(rt.id, "quiet", "simple");
    const response = await app.request(`/api/quests/${id}/activity`);
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 200, body: [] });
  });

  it("returns recent activity in order with the default and explicit limits", async () => {
    const { activity, app, engine, rt } = setup();
    const questId = engine.life.createQuest(rt.id, "active", "simple");
    const lines = Array.from({ length: 200 }, (_, ts) => ({
      questId,
      agent: "worker",
      kind: "tool" as const,
      text: `activity ${ts}`,
      ts,
    }));
    for (const line of lines) activity.push(line);

    for (const [query, expected] of [
      ["", lines.slice(-100)],
      ["?limit=1", lines.slice(-1)],
      ["?limit=200", lines],
    ] as const) {
      const response = await app.request(`/api/quests/${questId}/activity${query}`);
      expect({ status: response.status, body: await response.json() }).toEqual({ status: 200, body: expected });
    }
  });
});

describe("transcript api", () => {
  const session: TranscriptSession = {
    sessionId: "s1",
    agent: "planner",
    title: "planner:abc",
    created: 1,
    cost: 0.5,
    entries: [{ kind: "text", ts: 2, text: "hello", truncated: false }],
  };

  it("returns sessions from the port using the stored session ids", async () => {
    const fake = createFakeTranscript([session]);
    const ctx = setup({}, fake.port);
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    ctx.engine.life.setWorkspace(id, "/wt/x", { sessionId: "run-1" });
    ctx.engine.store.stepState.setSession(id, "plan", "plan-1");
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

  it("revalidates unchanged transcript bodies and sends a full snapshot when content changes", async () => {
    const sessions = [session];
    const ctx = setup({}, { transcript: () => Promise.resolve(sessions) });
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    const first = await ctx.app.request(`/api/quests/${id}/transcript`);
    const tag = first.headers.get("etag");
    expect(tag).toBeTruthy();
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    const unauthenticated = await ctx.rawApp.request(`/api/quests/${id}/transcript`, { headers: { "If-None-Match": tag ?? "" } });
    expect(unauthenticated.status).toBe(401);
    const same = await ctx.app.request(`/api/quests/${id}/transcript`, { headers: { "If-None-Match": tag ?? "" } });
    expect(same.status).toBe(304);
    expect(await same.text()).toBe("");
    sessions[0] = { ...session, entries: [] };
    const changed = await ctx.app.request(`/api/quests/${id}/transcript`, { headers: { "If-None-Match": tag ?? "" } });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(tag);
    expect(await changed.json()).toEqual({ sessions });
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
    { dir: "/wt/proj/arise_one", ref: "arise/one", head: "1" },
    { dir: "/wt/proj/arise_two", ref: "arise/two", head: "2" },
    { dir: "/wt/proj/arise_three", ref: "arise/three", head: "3" },
    { dir: "/wt/proj/arise_base", ref: "main", head: "4" },
  ];
  const post = (app: ReturnType<typeof setup>["app"], id: string, body: unknown) =>
    app.request(`/api/quests/${id}/worktree`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  function questOn(ctx: ReturnType<typeof setup>, dir: string, session?: string) {
    const id = ctx.engine.life.createQuest(ctx.rt.id, "work", "simple");
    ctx.engine.life.setWorkspace(id, dir, session === undefined ? {} : { sessionId: session });
    return id;
  }

  it("returns 404 when listing worktrees for an unknown quest", async () => {
    const { app } = setup();
    const response = await app.request("/api/quests/nope/worktrees");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not found" });
  });

  it("returns 409 when listing worktrees for a quest without a repository", async () => {
    const { app, engine } = setup();
    const id = engine.life.createQuest(null, "work", "simple");
    const response = await app.request(`/api/quests/${id}/worktrees`);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "quest has no repository" });
  });

  it("lists worktrees with current and usedBy markers", async () => {
    const ctx = setup({ workdirs: WT });
    const mine = questOn(ctx, "/wt/proj/arise_one");
    const other = questOn(ctx, "/wt/proj/arise_two");
    const response = await ctx.app.request(`/api/quests/${mine}/worktrees`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { dir: "/wt/proj/arise_one", branch: "arise/one", head: "1", current: true, usedBy: null },
      { dir: "/wt/proj/arise_two", branch: "arise/two", head: "2", current: false, usedBy: other },
      { dir: "/wt/proj/arise_three", branch: "arise/three", head: "3", current: false, usedBy: null },
      { dir: "/wt/proj/arise_base", branch: "main", head: "4", current: false, usedBy: null },
    ]);
  });

  it("returns 500 when the repository worktree listing fails", async () => {
    const { app, engine, fake, rt } = setup();
    const id = engine.life.createQuest(rt.id, "work", "simple");
    fake.ports.repo.workdirs = () => Promise.reject(new Error("worktree listing failed"));
    const response = await app.request(`/api/quests/${id}/worktrees`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "worktree listing failed" });
  });

  it("ignores terminated quests when computing usedBy", async () => {
    const ctx = setup({ workdirs: WT });
    const mine = questOn(ctx, "/wt/proj/arise_one");
    const other = questOn(ctx, "/wt/proj/arise_two");
    ctx.engine.life.terminate(other, "x");
    const list = await listWorktrees(ctx.engine, mine);
    expect(list.find((w) => w.dir === "/wt/proj/arise_two")?.usedBy).toBeNull();
  });

  it("requires a target", async () => {
    const ctx = setup({ workdirs: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    expect((await post(ctx.app, id, {})).status).toBe(400);
  });

  it("switches an idle clean quest", async () => {
    const ctx = setup({ workdirs: WT });
    const id = questOn(ctx, "/wt/proj/arise_one", "s1");
    const r = await post(ctx.app, id, { target: "arise/three" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, worktree: "/wt/proj/arise_three", branch: "arise/three" });
    const q = ctx.engine.store.quests.must(id);
    expect(q).toMatchObject({ workdir: "/wt/proj/arise_three", ref: "arise/three", session_id: null, needs_human: 0 });
    expect(ctx.engine.queries.view(q).worktree).toBe("/wt/proj/arise_three");
  });

  it("refuses with 422 for the base branch, used worktrees and the current one", async () => {
    const ctx = setup({ workdirs: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    questOn(ctx, "/wt/proj/arise_two");
    for (const target of ["arise_base", "arise_two", "arise_one", "missing"]) {
      const r = await post(ctx.app, id, { target, confirm: true });
      expect(r.status).toBe(422);
      expect(((await r.json()) as { error: string }).error).not.toBe("");
    }
  });

  it("refuses quests that already pushed", async () => {
    const ctx = setup({ workdirs: WT });
    const id = questOn(ctx, "/wt/proj/arise_one");
    ctx.engine.life.markPublished(id);
    expect((await post(ctx.app, id, { target: "arise_three", confirm: true })).status).toBe(422);
  });

  it("asks for confirmation when dirty, then switches on confirm", async () => {
    const ctx = setup({ workdirs: WT, dirty: ["/wt/proj/arise_one"] });
    const id = questOn(ctx, "/wt/proj/arise_one");
    const first = await post(ctx.app, id, { target: "arise_three" });
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({ needsConfirm: true, reasons: ["current worktree has uncommitted changes"] });
    expect(ctx.engine.store.quests.must(id).workdir).toBe("/wt/proj/arise_one");
    expect((await post(ctx.app, id, { target: "arise_three", confirm: true })).status).toBe(200);
    expect(ctx.engine.store.quests.must(id).workdir).toBe("/wt/proj/arise_three");
  });

  it("aborts the agent and parks a running quest as needs human once confirmed", async () => {
    const ctx = setup({ workdirs: WT });
    const aborted: string[] = [];
    ctx.fake.ports.runtime.abort = (sessionId) => {
      aborted.push(sessionId);
      return Promise.reject(new Error("gone"));
    };
    const id = questOn(ctx, "/wt/proj/arise_one", "sess-1");
    ctx.engine.store.agentSessions.bind("sess-1", ctx.fake.agent.id, id);
    ctx.engine.life.setActivity(id, "active");
    expect((await post(ctx.app, id, { target: "arise_three" })).status).toBe(409);
    expect(aborted).toEqual([]);
    expect((await post(ctx.app, id, { target: "arise_three", confirm: true })).status).toBe(200);
    expect(aborted).toEqual(["sess-1"]);
    const q = ctx.engine.store.quests.must(id);
    expect(q).toMatchObject({ needs_human: 1, needs_human_reason: "worktree switched", session_id: null });
  });

  it("does not abort when a running quest has no session", async () => {
    const ctx = setup({ workdirs: WT });
    let calls = 0;
    ctx.fake.ports.runtime.abort = () => {
      calls += 1;
      return Promise.resolve();
    };
    const id = questOn(ctx, "/wt/proj/arise_one");
    ctx.engine.life.setActivity(id, "active");
    await switchWorktree(ctx.engine, id, "arise_three", true);
    expect(calls).toBe(0);
    expect(ctx.engine.store.quests.must(id).needs_human_reason).toBe("worktree switched");
  });
});

describe("cdc", () => {
  it("broadcasts new changes once", async () => {
    const { engine, rt } = setup();
    const cdc = new ChangeBroadcaster(engine.store);
    const seen: number[] = [];
    cdc.subscribe((c) => seen.push(c.length));
    await engine.commands.start(rt.name, "x", { pipeline: "simple" });
    cdc.tick();
    cdc.tick();
    expect(seen).toHaveLength(1);
  });
});

describe("cdc from the transition log", () => {
  it("reports step transitions with their quest and resolves quest events", async () => {
    const { engine, rt } = setup();
    const cdc = new ChangeBroadcaster(engine.store);
    const batches: { entity: string; op: string; questId: string | null }[][] = [];
    cdc.subscribe((c) => batches.push(c.map(({ entity, op, questId }) => ({ entity, op, questId }))));
    const id = await engine.commands.start(rt.name, "x", { pipeline: "simple" });
    await rt.dispatcher.idle();
    cdc.tick();
    const all = batches.flat();
    const transitions = all.filter((c) => c.entity === "step_transitions");
    expect(transitions.length).toBeGreaterThan(0);
    expect(transitions.every((c) => c.questId === id)).toBe(true);
    expect(all.some((c) => c.entity === "quest_events" && c.questId === id)).toBe(true);
    cdc.tick();
    expect(batches).toHaveLength(1);
  });
});
