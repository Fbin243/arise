import type { Context, Hono } from "hono";
import type { Engine } from "./engine.js";
import { runDoctor, type DoctorContext } from "./doctor.js";
import type { Watchdog } from "./watchdog.js";

async function body(c: Context): Promise<Record<string, unknown>> {
  const raw: unknown = await c.req.json().catch(() => ({}));
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function text(b: Record<string, unknown>, key: string): string {
  const v = b[key];
  return typeof v === "string" ? v.trim() : "";
}

export interface RecoveryDeps {
  engine: Engine;
  doctor: DoctorContext;
  watchdog?: Watchdog;
}

export function mountRecovery(api: Hono, d: RecoveryDeps): void {
  const { engine } = d;
  api.get("/health/doctor", async (c) => {
    const fresh = c.req.query("cached") !== "1" || d.watchdog?.latest() === undefined;
    return c.json(fresh ? await runDoctor(engine, d.doctor) : d.watchdog?.latest());
  });
  api.post("/health/doctor/scan", async (c) => c.json({ ok: true, ...(await (d.watchdog?.scan() ?? Promise.resolve({}))) }));
  api.post("/quests/:id/steps/:step/retry", (c) => {
    engine.controls(c.req.param("id")).retryStep(c.req.param("id"), c.req.param("step"));
    return c.json({ ok: true });
  });
  api.post("/quests/:id/steps/:step/skip", async (c) => {
    engine.controls(c.req.param("id")).skipStep(c.req.param("id"), c.req.param("step"), text(await body(c), "reason"));
    return c.json({ ok: true });
  });
  api.post("/quests/:id/steps/:step/goto", async (c) => {
    const note = text(await body(c), "text");
    engine.controls(c.req.param("id")).gotoStep(c.req.param("id"), c.req.param("step"), note === "" ? undefined : note);
    return c.json({ ok: true });
  });
  api.put("/quests/:id/facts", async (c) => {
    const b = await body(c);
    const facts = b.facts;
    if (typeof facts !== "object" || facts === null || Array.isArray(facts)) return c.json({ error: "facts must be an object" }, 400);
    const changed = engine.controls(c.req.param("id")).editFacts(c.req.param("id"), facts as Record<string, unknown>, b.replace === true);
    return c.json({ ok: true, changed });
  });
  api.post("/quests/:id/pause", async (c) => {
    const note = text(await body(c), "reason");
    engine.controls(c.req.param("id")).pause(c.req.param("id"), note === "" ? undefined : note);
    return c.json({ ok: true });
  });
  api.post("/quests/:id/unpause", (c) => {
    engine.controls(c.req.param("id")).unpause(c.req.param("id"));
    return c.json({ ok: true });
  });
  api.post("/quests/:id/interrupt", async (c) => {
    const reason = text(await body(c), "reason");
    const hit = engine.controls(c.req.param("id")).interrupt(c.req.param("id"), reason === "" ? undefined : reason);
    return c.json({ ok: true, interrupted: hit });
  });
}
