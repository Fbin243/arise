import { Hono } from "hono";
import { z } from "zod";
import type { MaintenanceGate } from "../app/maintenance.js";
import type { Identity } from "../upgrade/identity.js";
import { cancelDesktop, prepareDesktop, sealDesktop } from "../upgrade/desktop-handoff.js";
import { valid } from "./validate.js";
import type { ApiAuth } from "./auth.js";

export function desktopUpgradeRoutes(d: { home: string; gate: MaintenanceGate; identity: () => Identity; auth: ApiAuth }) {
  const body = z.strictObject({ nonce: z.string().min(32).max(128) });
  return new Hono()
    .use("/upgrade/desktop/*", async (c, next) => {
      if (!d.auth.bearer(c.req.header("authorization"))) return c.json({ error: "native bearer authentication required" }, 401);
      return await next();
    })
    .post("/upgrade/desktop/prepare", valid("json", body), async (c) => {
      const ok = await prepareDesktop({ ...d, identity: d.identity() }, c.req.valid("json").nonce);
      if (!ok) return c.json({ error: "desktop handoff is unavailable, busy or did not drain" }, 409);
      return c.json({ ok: true });
    })
    .post("/upgrade/desktop/cancel", valid("json", body), async (c) => {
      if (!(await cancelDesktop(d, c.req.valid("json").nonce))) return c.json({ error: "desktop handoff cannot be cancelled" }, 409);
      return c.json({ ok: true });
    })
    .post("/upgrade/desktop/seal", valid("json", body), (c) => {
      if (!sealDesktop(d, c.req.valid("json").nonce)) return c.json({ error: "desktop handoff cannot stop" }, 409);
      return c.json({ ok: true });
    })
    .post("/upgrade/desktop/abort", valid("json", body), async (c) => {
      if (!(await cancelDesktop(d, c.req.valid("json").nonce, true))) return c.json({ error: "desktop handoff cannot abort" }, 409);
      return c.json({ ok: true });
    });
}
