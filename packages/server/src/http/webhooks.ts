import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { QuestService } from "../app/quest-service.js";
import { handleHook } from "../app/webhook-router.js";
import { HostAllowlist, hostGuard } from "./host-guard.js";

export function createWebhookApp(engine: QuestService, hosts: HostAllowlist = new HostAllowlist()) {
  return new Hono()
    .use("*", hostGuard(hosts))
    .get("/health", (c) => c.json({ ok: true }))
    .post("/hooks/:id", async (c) => {
      if (engine.maintenance.active) {
        c.header("retry-after", "5");
        return c.text("maintenance", 503);
      }
      const raw = await c.req.text();
      const headers = Object.fromEntries(c.req.raw.headers.entries());
      const query = Object.fromEntries(Object.entries(c.req.query()).filter((entry): entry is [string, string] => entry[1] !== undefined));
      const result = await handleHook(engine, c.req.param("id"), { headers, raw, query });
      return c.text(result.body, result.status as ContentfulStatusCode);
    });
}
