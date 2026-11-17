import { describe, expect, it } from "bun:test";
import { sign } from "@octokit/webhooks-methods";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFakePorts, type AccountsPort, type Trigger } from "@arise/core";
import { ActivityHub } from "./activity.js";
import { ChangeBroadcaster } from "./cdc.js";
import { Engine } from "./engine.js";
import { createApp } from "./http.js";
import { FileLog } from "./logger.js";
import { createAccountsHost, ModelOverrides } from "./model-overrides.js";
import { ARISE_ROOT, insideAriseTree } from "./registry-store.js";
import { Scheduler, type ScheduledTrigger } from "./scheduler.js";
import { handleWebhook } from "./webhooks.js";

const accounts: AccountsPort = {
  models: () => Promise.resolve([]),
  providers: () => Promise.resolve([]),
  connectKey: () => Promise.resolve(),
  startOauth: () => Promise.resolve({ attemptId: "", url: "", instructions: "", needsCode: false }),
  oauthStatus: () => Promise.resolve({ status: "pending" }),
  completeOauth: () => Promise.resolve(),
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "arise-reg-api-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  mkdirSync(join(repo, ".arise"), { recursive: true });
  mkdirSync(home, { recursive: true });
  const fake = makeFakePorts();
  const engine = new Engine({ dbPath: ":memory:", ports: fake.ports, stopFile: join(dir, "STOP"), home });
  const rt = engine.registerRepo(repo);
  const log = new FileLog(join(home, "logs", "daemon.log"));
  const app = createApp({
    engine,
    accounts: createAccountsHost(accounts, new ModelOverrides(join(dir, "models.json")), () => ({})),
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: join(dir, "STOP"),
    log,
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  return { dir, home, repo, engine, rt, app, call, log, fake };
}

function items(data: Record<string, unknown>): { id: string; source: string; enabled: boolean }[] {
  return data.items as { id: string; source: string; enabled: boolean }[];
}

describe("registry api", () => {
  it("lists builtin bots and saves a user bot with a system prompt", async () => {
    const ctx = setup();
    const list = await ctx.call("GET", "/bots");
    expect(items(list.data).map((b) => `${b.id}:${b.source}`)).toContain("planner:builtin");
    const put = await ctx.call("PUT", "/bots/helper?scope=user", {
      value: { model: "openai/gpt-x", role: "helper", system: "Be helpful.", access: "read-only" },
    });
    expect(put.status).toBe(200);
    expect(readFileSync(join(ctx.home, "bots", "helper.md"), "utf8")).toBe("Be helpful.\n");
    const got = await ctx.call("GET", "/bots/helper");
    expect(got.data).toMatchObject({ id: "helper", source: "user", value: { system: "Be helpful.", model: "openai/gpt-x" } });
    const test = await ctx.call("POST", "/bots/helper/test", { prompt: "hi" });
    expect(test.data).toMatchObject({ ok: true, rendered: "Be helpful.\n\nhi" });
  });

  it("rejects saves that break other entries and rolls back", async () => {
    const ctx = setup();
    const r = await ctx.call("PATCH", "/bots/reviewer?scope=user", { enabled: false });
    expect(r.status).toBe(422);
    expect(r.data.problems).toContain('pipeline code-quest step review: bot "reviewer" is disabled');
    expect(existsSync(join(ctx.home, "bots", "reviewer.yaml"))).toBe(false);
    const ok = await ctx.call("PATCH", "/bots/researcher?scope=user", { enabled: false });
    expect(ok.status).toBe(200);
    expect(items((await ctx.call("GET", "/bots")).data).find((b) => b.id === "researcher")?.enabled).toBe(false);
    expect((await ctx.call("DELETE", "/bots/planner?scope=user")).status).toBe(409);
    expect((await ctx.call("DELETE", "/bots/researcher?scope=user")).status).toBe(200);
    const bad = await ctx.call("PUT", "/bots/x?scope=user", { value: { access: "root" } });
    expect(bad.status).toBe(422);
  });

  it("writes project scope and refuses the arise source tree", async () => {
    const ctx = setup();
    const raw = "steps:\n  - { id: hello, kind: notify, with: { text: hi } }\n";
    const put = await ctx.call("PUT", `/pipelines/hello?scope=project&repo=${ctx.rt.id}`, { raw });
    expect(put.status).toBe(200);
    expect(existsSync(join(ctx.repo, ".arise", "pipelines", "hello.yaml"))).toBe(true);
    expect(ctx.rt.pipeline.registries.pipelines.has("hello")).toBe(true);
    const test = await ctx.call("POST", `/pipelines/code-quest/test?repo=${ctx.rt.id}`);
    expect(test.data).toMatchObject({ ok: true, problems: [] });
    expect((test.data.edges as unknown[]).length).toBeGreaterThan(5);
    const run = await ctx.call("POST", "/pipelines/hello/run", { repo: ctx.rt.id, prompt: "say hi" });
    expect(ctx.engine.store.mustQuest(String(run.data.id)).pipeline).toBe("hello");
    expect(insideAriseTree(join(ARISE_ROOT, "defaults", "bots", "x.yaml"))).toBe(true);
    expect(insideAriseTree(ctx.repo)).toBe(false);
    const self = ctx.engine.registerRepo(ARISE_ROOT);
    const refused = await ctx.call("PUT", `/skills/x?scope=project&repo=${self.id}`, { raw: "hello" });
    expect(refused.status).toBe(403);
  });

  it("tests tools, reads config schema and steps", async () => {
    const ctx = setup();
    await ctx.call("PUT", "/tools/greet?scope=user", { value: { command: "echo", args: ["hi {{name}}"] } });
    const run = await ctx.call("POST", "/tools/greet/test", { args: { name: "bob" } });
    expect(run.data).toMatchObject({ ok: true, exitCode: 0, stdout: "hi bob\n" });
    const schema = await ctx.call("GET", "/config/schema");
    expect(JSON.stringify(schema.data)).toContain("maxConcurrent");
    const put = await ctx.call("PUT", `/config?scope=project&repo=${ctx.rt.id}`, { value: { limits: { maxConcurrent: 4 } } });
    expect(put.status).toBe(200);
    expect(ctx.rt.config.limits.maxConcurrent).toBe(4);
    const bad = await ctx.call("PUT", "/config?scope=user", { value: { limits: { maxConcurrent: -1 } } });
    expect(bad.status).toBe(422);
    const q = await ctx.call("POST", "/quests", { repo: ctx.rt.id, prompt: "x", pipeline: "code-quest" });
    const steps = await ctx.call("GET", `/quests/${String(q.data.id)}/steps`);
    expect(Array.isArray(steps.data)).toBe(true);
  });

  it("manages keys without returning values", async () => {
    const ctx = setup();
    expect((await ctx.call("PUT", "/keys/ARISE_TEST_KEY", { value: "supersecretvalue" })).status).toBe(200);
    const list = await ctx.call("GET", "/keys");
    expect(JSON.stringify(list.data)).not.toContain("supersecretvalue");
    expect(list.data).toEqual([{ name: "ARISE_TEST_KEY", redacted: "su…ue", length: 16 }] as unknown as Record<string, unknown>);
    expect(statSync(join(ctx.home, ".env")).mode & 0o777).toBe(0o600);
    expect((await ctx.call("DELETE", "/keys/ARISE_TEST_KEY")).status).toBe(200);
    expect(process.env.ARISE_TEST_KEY).toBeUndefined();
    expect((await ctx.call("PUT", "/keys/bad-name", { value: "x" })).status).toBe(400);
  });

  it("aggregates analytics, sessions and logs", async () => {
    const ctx = setup();
    const id = ctx.engine.life.createQuest(ctx.rt.id, "q", "code-quest");
    ctx.engine.life.recordCost(id, "planner", 0.5, 10, { model: "m/a", step: "plan", sessionId: "s1" });
    ctx.engine.life.recordCost(id, "implementer", 0.25, 5, { model: "m/b", step: "implement", sessionId: "s2" });
    const byModel = await ctx.call("GET", "/analytics?groupBy=model");
    expect(byModel.data.rows).toEqual([
      { key: "m/a", usd: 0.5, tokens: 10, runs: 1 },
      { key: "m/b", usd: 0.25, tokens: 5, runs: 1 },
    ]);
    const s = await ctx.call("GET", "/sessions?q=implement");
    expect((s.data as unknown as { sessionId: string }[]).map((r) => r.sessionId)).toEqual(["s2"]);
    ctx.log.log("warn", "careful", { a: 1 });
    ctx.log.log("info", "fine");
    const logs = await ctx.call("GET", "/logs?level=warn");
    expect(logs.data.entries).toMatchObject([{ level: "warn", msg: "careful", fields: { a: 1 } }]);
  });
});

describe("triggers", () => {
  const trigger = (cron: string): Trigger => ({
    id: "t",
    description: "",
    pipeline: "code-quest",
    kind: "schedule",
    cron,
    prompt: "{{date}}",
    enabled: true,
  });

  it("fires schedules on an injected clock", async () => {
    let now = Date.parse("2026-01-01T02:59:00Z");
    const fired: number[] = [];
    const st: ScheduledTrigger = { key: "r:t", repoId: "r", repoName: "r", source: "user", trigger: trigger("0 3 * * *") };
    const s = new Scheduler({ list: () => [st], fire: async (_t, at) => void fired.push(at), now: () => now });
    s.stop();
    await s.tick();
    now += 30_000;
    expect(await s.tick()).toEqual([]);
    now += 60_000;
    expect(await s.tick()).toEqual(["r:t"]);
    expect(await s.tick()).toEqual([]);
    expect(fired).toHaveLength(1);
  });

  it("starts quests from matching webhook triggers and lists schedules", async () => {
    const ctx = setup();
    writeFileSync(join(ctx.repo, ".arise", "config.yaml"), "");
    mkdirSync(join(ctx.repo, ".arise", "triggers"), { recursive: true });
    writeFileSync(
      join(ctx.repo, ".arise", "triggers", "on-issue.yaml"),
      "pipeline: code-quest\nkind: webhook\nevent: { name: issues, action: opened }\nprompt: 'Fix {{title}} #{{number}}'\n",
    );
    writeFileSync(join(ctx.repo, ".arise", "triggers", "nightly.yaml"), "pipeline: code-quest\nkind: schedule\ncron: '0 3 * * *'\n");
    ctx.engine.reloadAll();
    const raw = JSON.stringify({ action: "opened", repository: { full_name: "o/proj" }, issue: { number: 7, title: "crash" } });
    const deps = { engine: ctx.engine, secret: "s", triggerLabel: "x", resolveLocalPath: () => ctx.repo };
    const r = await handleWebhook(deps, { event: "issues", delivery: "d1", signature: await sign("s", raw) }, raw);
    expect(r.body).toStartWith("triggered ");
    expect(ctx.engine.store.quests().map((q) => q.prompt)).toContain("Fix crash #7");
    const sched = await ctx.call("GET", "/schedules");
    expect(sched.data).toMatchObject([{ triggerId: "nightly", source: "project", cron: "0 3 * * *" }]);
  });
});
