import { Hono } from "hono";
import { z } from "zod";
import type { UpgradeBootControl } from "../upgrade/boot-control.js";
import { valid } from "./validate.js";

const controlBody = z.strictObject({
  operation: z.string().regex(/^(?:[A-Za-z0-9-]{3,64}|desktop-[a-fA-F0-9]{64})$/),
  nonce: z.string().min(6).max(128),
});

export function upgradeControlRoutes(control: UpgradeBootControl | undefined) {
  return new Hono()
    .get("/upgrade/readiness", (c) => {
      c.header("cache-control", "no-store");
      if (control === undefined) return c.json({ error: "readiness is unavailable", code: "upgrade-unavailable" }, 503);
      return c.json(control.readiness());
    })
    .post("/upgrade/commit", valid("json", controlBody), async (c) => {
      if (control === undefined || !(await control.commit(c.req.valid("json")))) {
        return c.json({ error: "commit does not match the maintenance handoff", code: "handoff-mismatch" }, 409);
      }
      return c.json({ ok: true });
    })
    .post("/upgrade/hold", valid("json", controlBody), async (c) => {
      if (control === undefined || !(await control.hold(c.req.valid("json")))) {
        return c.json({ error: "hold does not match the maintenance handoff", code: "handoff-mismatch" }, 409);
      }
      return c.json({ ok: true });
    });
}
