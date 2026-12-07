import { ReservedFactKeyError, StepOpenError } from "@arise/core";
import { Hono } from "hono";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { requireQuest } from "./quest-guard.js";
import { record, valid } from "./validate.js";
import { healthFindings } from "../app/quest-health.js";
import { decideDoctor, doctorReport, startQuestDoctor } from "../app/quest-doctor.js";

export interface RecoveryRouteDeps {
  engine: QuestService;
}

const reason = z.object({ reason: z.string().trim().optional() });
const note = z.object({ text: z.string().trim().optional() });
const factsBody = z.object({ facts: record, replace: z.boolean().optional() });

function present(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

export function recoveryRoutes(d: RecoveryRouteDeps) {
  const { engine } = d;
  const controls = (id: string) => engine.commands.controls(id);
  const guard = requireQuest(engine);
  return new Hono()
    .post("/quests/:id/restart", valid("json", z.object({ fromStart: z.boolean().optional() })), guard, (c) => {
      engine.commands.restart(c.req.param("id"), { fromStart: c.req.valid("json").fromStart === true });
      return c.json({ ok: true });
    })
    .get("/health/doctor", valid("query", z.object({ cached: z.string().optional() })), async (c) => {
      const latest = engine.recovery.latest();
      const fresh = c.req.valid("query").cached !== "1" || latest === undefined;
      return c.json(fresh ? await engine.recovery.doctor() : latest);
    })
    .post("/health/doctor/scan", async (c) => c.json({ ok: true, ...(await engine.recovery.scan()) }))
    .get("/health/doctor/quests", (c) => c.json(healthFindings(engine.store)))
    .post("/quests/:id/doctor", guard, async (c) => c.json(await startQuestDoctor(engine, c.req.param("id"))))
    .get("/quests/:id/doctor", guard, (c) => c.json(doctorReport(engine, c.req.param("id"))))
    .post(
      "/quests/:id/doctor/decide",
      valid("json", z.strictObject({ child: z.string(), solution: z.string().optional(), feedback: z.string().max(8000).optional() })),
      guard,
      async (c) => {
        await decideDoctor(engine, c.req.param("id"), c.req.valid("json"));
        return c.json({ ok: true });
      },
    )
    .post("/quests/:id/steps/:step/retry", guard, (c) => {
      try {
        controls(c.req.param("id")).retryStep(c.req.param("id"), c.req.param("step"));
      } catch (error) {
        if (!(error instanceof StepOpenError)) throw error;
        return c.json({ error: error.message }, error.kind === "unknown_step" ? 404 : 409);
      }
      return c.json({ ok: true });
    })
    .post("/quests/:id/steps/:step/skip", valid("json", reason), (c) => {
      controls(c.req.param("id")).skipStep(c.req.param("id"), c.req.param("step"), c.req.valid("json").reason ?? "");
      return c.json({ ok: true });
    })
    .post("/quests/:id/steps/:step/goto", valid("json", note), (c) => {
      controls(c.req.param("id")).gotoStep(c.req.param("id"), c.req.param("step"), present(c.req.valid("json").text));
      return c.json({ ok: true });
    })
    .put("/quests/:id/facts", valid("json", factsBody), (c) => {
      const body = c.req.valid("json");
      const id = c.req.param("id");
      try {
        const changed = controls(id).editFacts(id, body.facts, body.replace === true);
        return c.json({ ok: true, changed });
      } catch (error) {
        if (error instanceof ReservedFactKeyError) return c.json({ error: error.message }, 400);
        throw error;
      }
    })
    .post("/quests/:id/pause", valid("json", reason), guard, (c) => {
      controls(c.req.param("id")).pause(c.req.param("id"), present(c.req.valid("json").reason));
      return c.json({ ok: true });
    })
    .post("/quests/:id/unpause", guard, (c) => {
      controls(c.req.param("id")).unpause(c.req.param("id"));
      return c.json({ ok: true });
    })
    .post("/quests/:id/interrupt", valid("json", reason), guard, (c) => {
      const hit = controls(c.req.param("id")).interrupt(c.req.param("id"), present(c.req.valid("json").reason));
      return c.json({ ok: true, interrupted: hit });
    });
}
