import { Hono } from "hono";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { deleteGuardrail, guardrailGet, guardrailList, saveGuardrail, setGuardrailEnabled, testGuardrail } from "../app/guardrail-store.js";
import { repoOf, targetOf } from "../app/registry-store.js";
import { record, scopeQuery, valid } from "./validate.js";

const idParam = z.object({ id: z.string() });
const repoQuery = z.object({ repo: z.string().optional() });
const toggleBody = z.object({ enabled: z.boolean({ error: "enabled (boolean) required" }) });
const testBody = z.object({
  point: z.string().optional(),
  input: record.optional(),
  labels: z.record(z.string(), z.string()).optional(),
});

export function guardrailRoutes(engine: QuestService) {
  return new Hono()
    .get("/guardrails", valid("query", repoQuery), (c) => c.json(guardrailList(engine, repoOf(engine, c.req.valid("query").repo))))
    .get("/guardrails/:id", valid("param", idParam), valid("query", repoQuery), (c) =>
      c.json(guardrailGet(engine, c.req.valid("param").id, repoOf(engine, c.req.valid("query").repo))),
    )
    .put("/guardrails/:id", valid("param", idParam), valid("query", scopeQuery), valid("json", record), (c) => {
      const q = c.req.valid("query");
      const target = targetOf(engine, q.scope, q.repo);
      const saved = saveGuardrail(engine, c.req.valid("param").id, target, c.req.valid("json"));
      return c.json({ ok: true, ...saved, entry: guardrailGet(engine, saved.id, target.repo) });
    })
    .patch("/guardrails/:id", valid("param", idParam), valid("query", scopeQuery), valid("json", toggleBody), (c) => {
      const q = c.req.valid("query");
      const target = targetOf(engine, q.scope, q.repo);
      const saved = setGuardrailEnabled(c.req.valid("param").id, target, c.req.valid("json").enabled);
      return c.json({ ok: true, ...saved, entry: guardrailGet(engine, saved.id, target.repo) });
    })
    .delete("/guardrails/:id", valid("param", idParam), valid("query", scopeQuery), (c) => {
      const q = c.req.valid("query");
      return c.json({ ok: true, ...deleteGuardrail(c.req.valid("param").id, targetOf(engine, q.scope, q.repo)) });
    })
    .post("/guardrails/:id/test", valid("param", idParam), valid("query", repoQuery), valid("json", testBody), async (c) =>
      c.json(await testGuardrail(engine, c.req.valid("param").id, repoOf(engine, c.req.valid("query").repo), c.req.valid("json"))),
    );
}
