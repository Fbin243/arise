import { expect, test } from "bun:test";
import { hmacHeader } from "@arise/core";
import { setup } from "../app/test-support.js";
import { createWebhookApp } from "./webhooks.js";

test("webhook listener preserves first query values, empty values and decoded strings", async () => {
  const { engine } = setup({}, undefined, {
    "webhooks/x.yaml": "then:\n  - uses: event.emit\n    with:\n      event: custom.query\n",
  });
  const app = createWebhookApp(engine);
  try {
    for (const [suffix, query] of [
      ["", {}],
      ["?team=support&team=other&empty=&flag&text=hello%20world", { team: "support", empty: "", flag: "", text: "hello world" }],
    ] as const) {
      const response = await app.request(`/hooks/x${suffix}`, { method: "POST", body: "{}" });
      expect(response.status).toBe(202);
      expect(engine.store.events.bus(["hook.x"], 0).at(-1)?.payload).toHaveProperty("query", query);
    }
  } finally {
    await engine.quiesce();
    engine.close();
  }
});

test("webhook listener exposes only health and signed hooks, never API or dashboard", async () => {
  const { engine, rawApp } = setup({}, undefined, {
    "webhooks/x.yaml": "verify:\n  hmac-sha256:\n    secret: HOOK_SECRET\n    header: x-signature\nthen: []\n",
  });
  engine.secrets.set("HOOK_SECRET", "test-secret");
  engine.reloadAll();
  const app = createWebhookApp(engine);
  const server = Bun.serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  try {
    for (const path of ["/api/quests", "/api/health", "/", "/auth?token=x"]) {
      expect((await fetch(new URL(path, server.url))).status).toBe(404);
    }
    expect(await (await fetch(new URL("/health", server.url))).json()).toEqual({ ok: true });
    expect((await app.request("/hooks/x", { method: "POST", body: "{}" })).status).toBe(401);
    const raw = "{}";
    const signed = await app.request("/hooks/x", {
      method: "POST",
      body: raw,
      headers: { "x-signature": hmacHeader("test-secret", raw, "") },
    });
    expect(signed.status).toBe(202);
    expect((await rawApp.request("/hooks/x", { method: "POST", body: raw })).status).toBe(404);
  } finally {
    await server.stop(true);
    await engine.quiesce();
    engine.close();
  }
});
