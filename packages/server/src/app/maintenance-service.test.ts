import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./test-support.js";
import { createWebhookApp } from "../http/webhooks.js";
import { handleHook } from "./webhook-router.js";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

function fixture() {
  const ctx = setup();
  closers.push(() => ctx.engine.close());
  return ctx;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function post(app: { request: (path: string, init: RequestInit) => Response | Promise<Response> }, text: string, repo: string) {
  return app.request("/api/requests", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo, text, source: "http" }),
  });
}

describe("maintenance over a real service", () => {
  it("rejects writes with a retryable 503 while reads, STOP and upgrade control stay open, then accepts them again", async () => {
    const { app, engine, rt } = fixture();
    expect(engine.maintenance.begin("op")).toBe(true);
    const blocked = await post(app, "later", rt.name);
    expect(blocked.status).toBe(503);
    expect(blocked.headers.get("retry-after")).toBe("5");
    expect(await blocked.json()).toMatchObject({ code: "maintenance" });
    expect((await app.request("/api/quests")).status).toBe(200);
    expect((await app.request("/api/version")).status).toBe(200);
    expect((await app.request("/api/stop", { method: "POST" })).status).toBe(200);
    expect(existsSync(engine.stopFile)).toBe(true);
    expect((await app.request("/api/restart", { method: "POST" })).status).toBe(503);
    engine.maintenance.release("op");
    expect((await post(app, "now", rt.name)).status).toBe(201);
    expect(existsSync(engine.stopFile)).toBe(true);
  });

  it("webhook ingress is refused with a retry hint instead of being acknowledged and lost", async () => {
    const { engine } = fixture();
    const hooks = createWebhookApp(engine);
    engine.maintenance.begin("op");
    const res = await hooks.request("/hooks/anything", { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
    engine.maintenance.release("op");
    expect((await hooks.request("/hooks/anything", { method: "POST", body: "{}" })).status).not.toBe(503);
  });

  it("waits for a running agent, does not start queued quests, and abort resumes them without losing any", async () => {
    const { app, engine, rt, fake } = fixture();
    let release: () => void = () => undefined;
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    const base = fake.agent.runAgent.bind(fake.agent);
    let first = true;
    fake.agent.runAgent = async (a) => {
      if (first) {
        first = false;
        await open;
      }
      return base(a);
    };
    const created = (await (await post(app, "one", rt.name)).json()) as { id: string };
    await sleep(30);
    engine.maintenance.begin("op");
    expect(engine.maintenance.activity().running).toBe(1);
    const stuck = await engine.maintenance.drain("op", 50);
    expect(stuck.drained).toBe(false);
    expect(engine.maintenance.phase).toBe("draining");
    engine.maintenance.release("op");
    expect(engine.maintenance.phase).toBe("running");
    release();
    await rt.dispatcher.idle();
    const detail = (await (await app.request(`/api/quests/${created.id}`)).json()) as { status: string };
    expect(detail.status).not.toBe("failed");
  });

  it("reaches maintenance once the running work finishes and nothing starts in between", async () => {
    const { app, engine, rt, fake } = fixture();
    let release: () => void = () => undefined;
    const open = new Promise<void>((resolve) => {
      release = resolve;
    });
    const base = fake.agent.runAgent.bind(fake.agent);
    let first = true;
    fake.agent.runAgent = async (a) => {
      if (first) {
        first = false;
        await open;
      }
      return base(a);
    };
    await post(app, "one", rt.name);
    await sleep(30);
    engine.maintenance.begin("op");
    const draining = engine.maintenance.drain("op", 5000);
    await sleep(20);
    release();
    const result = await draining;
    expect(result.drained).toBe(true);
    expect(engine.maintenance.phase).toBe("maintenance");
    expect(engine.maintenance.activity().running).toBe(0);
    writeFileSync(join(engine.stopFile), "x");
    engine.maintenance.release("op");
    expect(existsSync(engine.stopFile)).toBe(true);
  });

  it("boot hold blocks recovery, reload producers and watchdog scans until one acknowledged release", async () => {
    const { engine } = fixture();
    engine.maintenance.holdAtBoot("boot");
    expect(engine.automation.blocked).toBe(true);
    expect(() => engine.reloadAll()).not.toThrow();
    await engine.reconcileIntegrations();
    engine.automation.pump();
    engine.automation.arm();
    engine.automation.startTimers();
    await expect(engine.recover()).rejects.toThrow("recovery is blocked");
    await expect(engine.recovery.recover()).rejects.toThrow("recovery is blocked");
    await expect(engine.commands.start(null, "late", { pipeline: "simple" })).rejects.toThrow("blocked");
    await expect(engine.commands.signal("missing", { kind: "message", text: "late" })).rejects.toThrow("blocked");
    await expect(engine.commands.message("missing", "late")).rejects.toThrow("blocked");
    expect(() => engine.commands.resume("missing", "late")).toThrow("blocked");
    expect(() => engine.commands.restart("missing")).toThrow("blocked");
    expect(await engine.recovery.scan()).toEqual({ findings: 0, advanced: 0, watchers: 0, doctor: "ok" });
    expect((await engine.maintenance.drain("boot", 100)).drained).toBe(false);
    writeFileSync(engine.stopFile, "x");
    expect(await engine.maintenance.releaseAsync("boot")).toBe(true);
    expect(await engine.maintenance.releaseAsync("boot")).toBe(false);
    expect(engine.automation.blocked).toBe(false);
    expect(existsSync(engine.stopFile)).toBe(true);
  });

  it("waits for an admitted route script and retains its accepted quest without starting it while paused", async () => {
    const { engine, fake, rt } = setup({}, undefined, {
      "config.yaml": "configVersion: 1\nmodel: test/default\nroutes:\n  - { route: scripts/pick.sh }\n",
      "scripts/pick.sh": "#!/bin/sh\n",
    });
    closers.push(() => engine.close());
    let acknowledge: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    let entered: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fake.ports.script.run = async () => {
      entered();
      await pending;
      return { exitCode: 0, stdout: '{"pipeline":"simple"}', stderr: "", timedOut: false, truncated: false };
    };
    const request = engine.requests.submit({ text: "before pause", source: "fixture", repo: rt.name });
    await started;
    engine.maintenance.begin("op");
    await expect(engine.requests.submit({ text: "late", source: "fixture" })).rejects.toThrow("blocked");
    await expect(engine.requests.preview({ text: "late", source: "fixture" })).rejects.toThrow("blocked");
    expect((await engine.maintenance.drain("op", 10)).drained).toBe(false);
    acknowledge();
    expect(await request).toMatchObject({ ok: true });
    expect(engine.maintenance.activity().running).toBe(0);
    expect((await engine.maintenance.drain("op", 1000)).drained).toBe(true);
    expect(await engine.maintenance.releaseAsync("op")).toBe(true);
    await rt.dispatcher.idle();
  });

  it("counts synchronous webhook parser actions admitted before maintenance as in-flight work", async () => {
    const { engine, fake } = setup({}, undefined, {
      "webhooks/fixture.yaml": "then: []\nparser: parse.sh\n",
      "scripts/parse.sh": "#!/bin/sh\n",
    });
    closers.push(() => engine.close());
    let acknowledge: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    let entered: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fake.ports.script.run = async () => {
      entered();
      await pending;
      return { exitCode: 0, stdout: "{}", stderr: "", timedOut: false, truncated: false };
    };
    const request = handleHook(engine, "fixture", { headers: {}, raw: "{}", wait: true });
    await started;
    engine.maintenance.begin("op");
    expect(await handleHook(engine, "fixture", { headers: {}, raw: "{}" })).toMatchObject({ status: 503 });
    expect((await engine.maintenance.drain("op", 10)).drained).toBe(false);
    acknowledge();
    expect(await request).toMatchObject({ status: 200 });
    expect((await engine.maintenance.drain("op", 1000)).drained).toBe(true);
  });
});
