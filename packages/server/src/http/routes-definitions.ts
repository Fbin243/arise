import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { deleteDefinition, getDefinition, saveDefinition } from "../app/authoring-definitions.js";
import { atomicAuthoring, authoringTarget, listAuthoring, readAuthoring, removeAuthoring } from "../app/authoring-files.js";
import type { QuestService } from "../app/quest-service.js";
import { valid } from "./validate.js";

interface DefinitionDeps {
  engine: QuestService;
  onChange?: (() => void) | undefined;
}

const scope = z.strictObject({ scope: z.enum(["user", "project"]), repo: z.string().min(1).optional() });
const list = scope.extend({ limit: z.coerce.number().int().min(1).max(200).default(100) });
const kind = z.enum(["actions", "events", "watchers"]);
const definitionParam = z.object({ kind, id: z.string() });
const fileParam = z.object({ id: z.string() });
const definitionBody = z.union([z.strictObject({ raw: z.string() }), z.strictObject({ value: z.record(z.string(), z.unknown()) })]);
const fileBody = z.strictObject({ content: z.string(), executable: z.boolean() });

function definitions(d: DefinitionDeps) {
  return new Hono()
    .get("/definitions/:kind", valid("param", z.object({ kind })), valid("query", list), (c) => {
      const q = c.req.valid("query");
      const target = authoringTarget(d.engine, q.scope, q.repo);
      return c.json(listAuthoring({ target, folder: c.req.valid("param").kind }, q.limit));
    })
    .get("/definitions/:kind/:id", valid("param", definitionParam), valid("query", scope), (c) => {
      const q = c.req.valid("query");
      const p = c.req.valid("param");
      const target = authoringTarget(d.engine, q.scope, q.repo);
      return c.json(getDefinition({ target, folder: p.kind, id: p.id }));
    })
    .put("/definitions/:kind/:id", valid("param", definitionParam), valid("query", scope), valid("json", definitionBody), (c) => {
      const q = c.req.valid("query");
      const p = c.req.valid("param");
      const target = authoringTarget(d.engine, q.scope, q.repo);
      const result = saveDefinition(d.engine, { target, folder: p.kind, id: p.id }, c.req.valid("json"));
      d.onChange?.();
      return c.json(result);
    })
    .delete("/definitions/:kind/:id", valid("param", definitionParam), valid("query", scope), (c) => {
      const q = c.req.valid("query");
      const p = c.req.valid("param");
      const target = authoringTarget(d.engine, q.scope, q.repo);
      const result = deleteDefinition(d.engine, { target, folder: p.kind, id: p.id });
      d.onChange?.();
      return c.json(result);
    });
}

function scripts(d: DefinitionDeps) {
  return new Hono()
    .get("/script-files", valid("query", list), (c) => {
      const q = c.req.valid("query");
      const target = authoringTarget(d.engine, q.scope, q.repo);
      return c.json(listAuthoring({ target, folder: "scripts" }, q.limit));
    })
    .get("/script-files/:id", valid("param", fileParam), valid("query", scope), (c) => {
      const q = c.req.valid("query");
      const id = c.req.valid("param").id;
      const target = authoringTarget(d.engine, q.scope, q.repo);
      const file = readAuthoring({ target, folder: "scripts", id });
      return c.json({ id, scope: target.scope, ...file });
    })
    .put("/script-files/:id", valid("param", fileParam), valid("query", scope), valid("json", fileBody), (c) => {
      const q = c.req.valid("query");
      const id = c.req.valid("param").id;
      const target = authoringTarget(d.engine, q.scope, q.repo);
      const body = c.req.valid("json");
      const bytes = atomicAuthoring({ target, folder: "scripts", id }, body.content, body.executable);
      const reloadProblems = d.engine.reloadAll();
      d.onChange?.();
      return c.json({ ok: true, id, scope: target.scope, bytes, reloadProblems });
    })
    .delete("/script-files/:id", valid("param", fileParam), valid("query", scope), (c) => {
      const q = c.req.valid("query");
      const id = c.req.valid("param").id;
      const target = authoringTarget(d.engine, q.scope, q.repo);
      removeAuthoring({ target, folder: "scripts", id });
      const reloadProblems = d.engine.reloadAll();
      d.onChange?.();
      return c.json({ ok: true, id, scope: target.scope, reloadProblems });
    });
}

export function definitionRoutes(d: DefinitionDeps) {
  return new Hono()
    .use(
      "/definitions/*",
      bodyLimit({ maxSize: 1_048_576, onError: (c) => c.json({ error: "authoring request exceeds byte limit" }, 413) }),
    )
    .use(
      "/script-files/*",
      bodyLimit({ maxSize: 1_048_576, onError: (c) => c.json({ error: "authoring request exceeds byte limit" }, 413) }),
    )
    .route("/", definitions(d))
    .route("/", scripts(d));
}
