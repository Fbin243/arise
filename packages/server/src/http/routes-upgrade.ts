import { Hono } from "hono";
import { z } from "zod";
import { type UpgradeService, upgradePreferences } from "../upgrade/service.js";
import type { UpgradeCoordinator } from "../upgrade/coordinator.js";
import { valid } from "./validate.js";

const channel = z.enum(["stable", "prerelease"]).default("stable");
const checkQuery = z.object({ channel: z.enum(["stable", "prerelease"]).optional(), refresh: z.enum(["true", "false"]).optional() });
const inspectBody = z.strictObject({
  target: z.string().trim().min(1).optional(),
  channel: channel.optional(),
  preview: z.boolean().optional(),
  newerOnly: z.boolean().optional(),
});
const applyBody = z.strictObject({
  inspectionToken: z.string().min(1).max(128),
  confirm: z.string().min(1).max(128),
  idempotencyKey: z.string().min(1).max(128),
});

export function upgradeRoutes(service: UpgradeService, coordinator?: UpgradeCoordinator) {
  return new Hono()
    .get("/upgrade/check", valid("query", checkQuery), async (c) => {
      const q = c.req.valid("query");
      c.header("cache-control", "no-store");
      return c.json(await service.check(q.channel ?? "stable", q.refresh === "true"));
    })
    .get("/upgrade/versions", valid("query", checkQuery), async (c) => {
      const q = c.req.valid("query");
      c.header("cache-control", "no-store");
      return c.json(await service.versions(q.channel ?? "stable", q.refresh === "true"));
    })
    .get("/upgrade/preferences", (c) => {
      c.header("cache-control", "no-store");
      try {
        return c.json(service.preferences());
      } catch {
        return c.json({ error: "Could not read upgrade preferences" }, 500);
      }
    })
    .put("/upgrade/preferences", valid("json", upgradePreferences), (c) => {
      c.header("cache-control", "no-store");
      try {
        return c.json(service.setPreferences(c.req.valid("json")));
      } catch {
        return c.json({ error: "Could not save upgrade preferences" }, 500);
      }
    })
    .post("/upgrade/inspect", valid("json", inspectBody), async (c) => {
      const body = c.req.valid("json");
      c.header("cache-control", "no-store");
      return c.json(await service.inspect(body.target, body.channel ?? "stable", body.preview ?? false, body.newerOnly));
    })
    .post("/upgrade/apply", valid("json", applyBody), async (c) => {
      c.header("cache-control", "no-store");
      if (coordinator === undefined) return c.json({ error: "upgrade coordinator is unavailable", code: "upgrade-unavailable" }, 503);
      const result = await coordinator.apply(c.req.valid("json"));
      if (!result.ok) return c.json({ error: result.message, code: result.code }, result.status);
      return c.json(result, 202);
    });
}
