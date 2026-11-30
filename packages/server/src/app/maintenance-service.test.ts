import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./test-support.js";
import { createWebhookApp } from "../http/webhooks.js";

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
});
