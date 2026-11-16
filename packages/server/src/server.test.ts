import { describe, expect, it } from "vitest";
import { sign } from "@octokit/webhooks-methods";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts, type AccountsPort } from "@arise/core";
import { Engine } from "./engine.js";
import { ChangeBroadcaster } from "./cdc.js";
import { ActivityHub } from "./activity.js";
import { createApp } from "./http.js";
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

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "arise-srv-"));
  const repo = join(dir, "proj");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  writeFileSync(join(repo, ".arise", "config.yaml"), "verify:\n  commands:\n    - name: t\n      run: echo ok\n");
  const fake = makeFakePorts();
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
      bellion: { role: "planner", model: "anthropic/claude-opus-5-5" },
    })),
    cdc,
    activity: new ActivityHub(),
    allowedOrigins: defaultOrigins(7777),
    stopFile: join(dir, "STOP"),
    webhook,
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
    expect((await post({ agent: "bellion", model: "openai/none" })).status).toBe(500);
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
    expect(waiting.planText).toContain("bellion done");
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
