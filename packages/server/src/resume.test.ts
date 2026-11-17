import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts, type FakeOptions } from "@arise/core";
import { Engine } from "./engine.js";
import { ActivityHub } from "./activity.js";
import { createControl } from "./host.js";
import { createApp } from "./http.js";
import { defaultOrigins } from "./origin.js";

function setup(opts: FakeOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "arise-resume-"));
  const repo = join(dir, "proj");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  writeFileSync(join(repo, ".arise", "config.yaml"), "verify:\n  commands:\n    - name: t\n      run: echo ok\n");
  const fake = makeFakePorts(opts);
  const stopFile = join(dir, "STOP");
  const engine = new Engine({ dbPath: ":memory:", ports: fake.ports, stopFile });
  const rt = engine.registerRepo(repo);
  const activity = new ActivityHub();
  const control = createControl(engine, stopFile, activity);
  const app = createApp({
    engine,
    accounts: {
      models: () => Promise.resolve({ agents: [], settings: [], models: [] }),
    } as never,
    cdc: { subscribe: () => () => undefined, tick: () => undefined } as never,
    activity,
    allowedOrigins: defaultOrigins(7777),
    stopFile,
  });
  return { engine, rt, fake, control, app };
}

async function blockedQuest() {
  const ctx = setup({ commitCounts: [0] });
  const id = await ctx.engine.quest(ctx.rt.name, "add feature", "direct");
  await ctx.rt.dispatcher.idle();
  expect(ctx.engine.store.mustQuest(id).needs_human).toBe(1);
  return { ...ctx, id };
}

describe("engine.reply", () => {
  it("answers questions while the plan is asking", async () => {
    const ctx = setup({ bellionReplies: ["QUESTIONS:\n1. Which db?\nRecommended: sqlite"] });
    const id = await ctx.engine.quest(ctx.rt.name, "build it", "grill");
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.mustQuest(id).plan_state).toBe("asking");
    await ctx.engine.reply(id.slice(0, 8), "sqlite");
    expect(ctx.engine.store.mustQuest(id).plan_state).not.toBe("asking");
    expect(ctx.engine.store.mustQuest(id).needs_human).toBe(0);
  });

  it("sends feedback while the plan awaits approval", async () => {
    const ctx = setup();
    const id = await ctx.engine.quest(ctx.rt.name, "build it", "grill");
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.mustQuest(id).plan_state).toBe("approval");
    await ctx.engine.reply(id.slice(0, 8), "make it smaller");
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.mustQuest(id).plan_text).toBeTruthy();
    expect(ctx.fake.prompts.some((p) => p.agent === "bellion" && p.prompt.includes("make it smaller"))).toBe(true);
  });

  it("resumes a blocked quest with the guidance", async () => {
    const { engine, rt, fake, id } = await blockedQuest();
    await engine.reply(id.slice(0, 8), "write src/index.ts");
    await rt.dispatcher.idle();
    expect(fake.prompts.filter((p) => p.prompt === "User guidance: write src/index.ts")).toHaveLength(1);
    expect(engine.store.mustQuest(id).needs_human).toBe(0);
    expect(engine.store.mustQuest(id).stage).toBe("ci_wait");
    expect(engine.store.pr(id)).toBeDefined();
  });

  it("steers a running quest that is not blocked", async () => {
    const ctx = setup();
    const id = await ctx.engine.quest(ctx.rt.name, "build it", "direct");
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.mustQuest(id).needs_human).toBe(0);
    await ctx.engine.reply(id.slice(0, 8), "also add docs");
    expect(ctx.fake.prompts.some((p) => p.prompt.includes("also add docs"))).toBe(true);
    expect(ctx.fake.prompts.some((p) => p.prompt.startsWith("User guidance:"))).toBe(false);
  });

  it("steer resumes a blocked quest", async () => {
    const { engine, rt, fake, id } = await blockedQuest();
    await engine.steer(id, "try again differently");
    await rt.dispatcher.idle();
    expect(fake.prompts.some((p) => p.prompt === "User guidance: try again differently")).toBe(true);
  });

  it("rejects unknown quests", async () => {
    const { engine } = setup();
    await expect(engine.reply("nope", "x")).rejects.toThrow("unknown quest");
  });
});

describe("engine.approve", () => {
  it("explains when there is nothing to approve", async () => {
    const { engine, id } = await blockedQuest();
    await expect(engine.approve(id)).rejects.toThrow("reply with guidance or retry");
  });
});

describe("control.quest", () => {
  it("refuses an unknown repo and lists known ones", async () => {
    const { control, engine } = setup();
    await expect(control.quest("x", { repo: "nope" })).rejects.toThrow("unknown repo: nope. Known: proj");
    expect(engine.list()).toHaveLength(0);
  });

  it("falls back to the first repo only when no repo is given", async () => {
    const { control, engine } = setup();
    await control.quest("x", {});
    expect(engine.list()).toHaveLength(1);
  });

  it("uses the named repo", async () => {
    const { control, engine } = setup();
    await control.quest("x", { repo: "proj" });
    expect(engine.list()).toHaveLength(1);
  });
});

describe("http resume", () => {
  const post = (app: ReturnType<typeof setup>["app"], path: string, body: unknown) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("POST /quests/:id/resume resumes a blocked quest", async () => {
    const { app, rt, fake, id, engine } = await blockedQuest();
    expect((await post(app, `/api/quests/${id}/resume`, { text: "" })).status).toBe(400);
    expect((await post(app, `/api/quests/${id}/resume`, { text: "do the thing" })).status).toBe(200);
    await rt.dispatcher.idle();
    expect(fake.prompts.some((p) => p.prompt === "User guidance: do the thing")).toBe(true);
    expect(engine.store.mustQuest(id).needs_human).toBe(0);
  });

  it("POST /quests/:id/steer resumes a blocked quest", async () => {
    const { app, rt, fake, id } = await blockedQuest();
    expect((await post(app, `/api/quests/${id}/steer`, { text: "go" })).status).toBe(200);
    await rt.dispatcher.idle();
    expect(fake.prompts.some((p) => p.prompt === "User guidance: go")).toBe(true);
  });

  it("approve on a blocked quest without a PR is a client-visible error", async () => {
    const { app, id } = await blockedQuest();
    expect((await post(app, `/api/quests/${id}/approve`, {})).status).toBeGreaterThanOrEqual(400);
  });
});
