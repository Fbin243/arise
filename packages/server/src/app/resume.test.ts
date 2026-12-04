import { describe, expect, it } from "bun:test";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { ActivityHub } from "../infra/activity.js";
import { createClientParts, createPublicUrl } from "./client-parts.js";
import { setup as baseSetup } from "./test-support.js";

const RESUMABLE = [
  "id: resumable",
  "steps:",
  "  - id: build",
  "    resume: true",
  "    uses: agent",
  "    with:",
  "      prompt: build",
  "      agent: worker",
  "  - id: check",
  "    needs:",
  "      - build",
  "    uses: script",
  "    with:",
  "      shell: check",
].join("\n");

function setup(opts: Parameters<typeof baseSetup>[0] = {}) {
  const ctx = baseSetup(opts, undefined, { "pipelines/resumable.yaml": RESUMABLE });
  ctx.engine.reloadAll();
  const { control } = createClientParts({
    app: ctx.engine,
    activity: new ActivityHub(),
    cdc: new ChangeBroadcaster(ctx.engine.store),
    url: createPublicUrl(),
  });
  return { ...ctx, control };
}

async function blockedQuest() {
  const ctx = setup({ shellResults: [false, true] });
  const id = await ctx.engine.commands.start(ctx.rt.name, "add feature", { pipeline: "resumable" });
  await ctx.rt.dispatcher.idle();
  expect(ctx.engine.store.quests.must(id).needs_human).toBe(1);
  return { ...ctx, id };
}

describe("commands.message", () => {
  it("resumes a blocked quest with the guidance", async () => {
    const { engine, rt, fake, id } = await blockedQuest();
    await engine.commands.message(id, "write src/index.ts");
    await rt.dispatcher.idle();
    expect(fake.prompts.filter((p) => p.prompt === "User guidance: write src/index.ts")).toHaveLength(1);
    expect(engine.store.quests.must(id).needs_human).toBe(0);
    expect(engine.store.quests.must(id).completed).toBe(1);
  });

  it("steers a quest that is not blocked by emitting an event", async () => {
    const ctx = setup();
    const id = await ctx.engine.commands.start(ctx.rt.name, "build it", { pipeline: "simple" });
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.quests.must(id).needs_human).toBe(0);
    await ctx.engine.commands.message(id, "also add docs");
    expect(ctx.engine.store.events.recent(1)[0]).toMatchObject({ name: "quest.steer", payload: { quest: id, text: "also add docs" } });
  });

  it("steering a running agent aborts its turn and re-prompts the same session", async () => {
    const ctx = setup();
    const runtime = ctx.fake.agent;
    const base = runtime.runAgent.bind(runtime);
    const aborted: string[] = [];
    const seen: (string | undefined)[] = [];
    const entered = new Promise<void>((resolve) => {
      runtime.runAgent = (a) => {
        seen.push(a.sessionId);
        if (seen.length > 1) return base(a);
        a.onSession?.("sess-live");
        resolve();
        return new Promise((_, reject) => {
          runtime.abort = async (sid) => {
            aborted.push(sid);
            reject(new Error("aborted"));
          };
        });
      };
    });
    const id = await ctx.engine.commands.start(ctx.rt.name, "build it", { pipeline: "simple" });
    await entered;
    await ctx.engine.commands.message(id, "also add docs");
    await ctx.rt.dispatcher.idle();
    expect(aborted).toEqual(["sess-live"]);
    expect(seen).toEqual([undefined, "sess-live"]);
    expect(ctx.fake.prompts.at(-1)?.prompt).toContain("also add docs");
    expect(ctx.engine.store.events.bus(["quest.steer"], 0)).toHaveLength(0);
    expect(ctx.engine.store.quests.must(id).stage).toBe("gate");
    expect(ctx.engine.store.questEvents.list(id).map((e) => e.kind)).toContain("steer");
  });

  it("steer resumes a blocked quest", async () => {
    const { engine, rt, fake, id } = await blockedQuest();
    await engine.commands.message(id, "try again differently");
    await rt.dispatcher.idle();
    expect(fake.prompts.some((p) => p.prompt === "User guidance: try again differently")).toBe(true);
  });

  it("rejects unknown quests", async () => {
    const { engine } = setup();
    await expect(engine.commands.message("nope", "x")).rejects.toThrow("unknown quest");
  });
});

describe("commands.decide", () => {
  it("explains when there is nothing to approve", async () => {
    const { engine, id } = await blockedQuest();
    await expect(engine.commands.decide(id, "approve")).rejects.toThrow("nothing is waiting for that");
  });

  it("approves an approval step", async () => {
    const ctx = setup();
    const id = await ctx.engine.commands.start(ctx.rt.name, "build it", { pipeline: "simple" });
    await ctx.rt.dispatcher.idle();
    await ctx.engine.commands.decide(id, "approve");
    await ctx.rt.dispatcher.idle();
    expect(ctx.engine.store.quests.must(id).completed).toBe(1);
  });
});

describe("control.create", () => {
  it("refuses an unknown repo and lists known ones", async () => {
    const { control, engine } = setup();
    await expect(control.create("x", { repo: "nope" })).rejects.toThrow("unknown repo nope");
    expect(engine.queries.list()).toHaveLength(0);
  });

  it("falls back to the first repo only when no repo is given", async () => {
    const { control, engine } = setup();
    await control.create("x", {});
    expect(engine.queries.list()).toHaveLength(1);
  });

  it("passes pipeline and facts through", async () => {
    const { control, engine } = setup();
    await control.create("x", { repo: "proj", pipeline: "resumable", facts: { "note.a": 1 } });
    const [q] = engine.queries.list();
    expect(q?.facts).toMatchObject({ "note.a": 1, route: { by: "explicit", rule: "resumable" } });
    expect(engine.store.quests.must(q?.id ?? "").pipeline).toBe("resumable");
  });
});

describe("http message", () => {
  const post = (app: ReturnType<typeof setup>["app"], path: string, body: unknown) =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("POST /quests/:id/message resumes a blocked quest", async () => {
    const { app, rt, fake, id, engine } = await blockedQuest();
    expect((await post(app, `/api/quests/${id}/message`, { text: "" })).status).toBe(400);
    expect((await post(app, `/api/quests/${id}/message`, { text: "do the thing" })).status).toBe(200);
    await rt.dispatcher.idle();
    expect(fake.prompts.some((p) => p.prompt === "User guidance: do the thing")).toBe(true);
    expect(engine.store.quests.must(id).needs_human).toBe(0);
  });

  it("approve on a blocked quest is a client-visible error", async () => {
    const { app, id } = await blockedQuest();
    expect((await post(app, `/api/quests/${id}/decide`, { choice: "approve" })).status).toBeGreaterThanOrEqual(400);
  });
});
