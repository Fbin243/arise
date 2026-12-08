import { Hono } from "hono";
import type { ProcessJanitor } from "../infra/process-janitor.js";

export function janitorRoutes(janitor: ProcessJanitor | undefined) {
  return new Hono()
    .use("*", async (c, next) => {
      c.header("cache-control", "no-store");
      return await next();
    })
    .get("/janitor", (c) => {
      if (janitor === undefined) return c.json({ error: "ownership reconciliation unavailable" }, 503);
      return c.json(janitor.status());
    })
    .post("/janitor/dry-run", async (c) => {
      if (janitor === undefined) return c.json({ error: "ownership reconciliation unavailable" }, 503);
      if (janitor.status().running) return c.json({ error: "ownership reconciliation already running" }, 409);
      const report = await janitor.run(true);
      return c.json(report, report.error === undefined ? 200 : 503);
    })
    .post("/janitor/run", async (c) => {
      if (janitor === undefined) return c.json({ error: "ownership reconciliation unavailable" }, 503);
      if (janitor.status().running) return c.json({ error: "ownership reconciliation already running" }, 409);
      const report = await janitor.run(false);
      return c.json(report, report.error === undefined ? 200 : 503);
    });
}
