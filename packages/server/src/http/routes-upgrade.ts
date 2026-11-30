import { Hono } from "hono";
import { z } from "zod";
import type { UpgradeService } from "../upgrade/service.js";
import { valid } from "./validate.js";

const channel = z.enum(["stable", "prerelease"]).default("stable");
const checkQuery = z.object({ channel: z.enum(["stable", "prerelease"]).optional(), refresh: z.enum(["true", "false"]).optional() });
const inspectBody = z.strictObject({
  target: z.string().trim().min(1).optional(),
  channel: channel.optional(),
  preview: z.boolean().optional(),
});

export function upgradeRoutes(service: UpgradeService) {
  return new Hono()
    .get("/upgrade/check", valid("query", checkQuery), async (c) => {
      const q = c.req.valid("query");
      c.header("cache-control", "no-store");
      return c.json(await service.check(q.channel ?? "stable", q.refresh === "true"));
    })
    .post("/upgrade/inspect", valid("json", inspectBody), async (c) => {
      const body = c.req.valid("json");
      c.header("cache-control", "no-store");
      return c.json(await service.inspect(body.target, body.channel ?? "stable", body.preview ?? false));
    });
}
