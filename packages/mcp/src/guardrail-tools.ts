import { unwrap } from "@arise/client";
import { z } from "zod";
import { entryBody, normalizeEntry } from "./registry-tools.js";
import {
  id,
  normalizeScope,
  object,
  queryRepo,
  queryScope,
  register,
  repoShape,
  scopeShape,
  stringMap,
  type ToolContext,
} from "./tools.js";

export function registerGuardrailTools(ctx: ToolContext): void {
  const c = ctx.api.api.guardrails;
  register(ctx, {
    name: "arise_guardrail_list",
    operation: "guardrail_list",
    shape: repoShape,
    run: (a) => unwrap(c.$get({ query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_guardrail_get",
    operation: "guardrail_get",
    shape: { id, ...repoShape },
    run: (a) => unwrap(c[":id"].$get({ param: { id: a.id }, query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_guardrail_save",
    operation: "guardrail_save",
    shape: { id, ...scopeShape, raw: z.string().optional(), value: object.optional() },
    normalize: normalizeEntry,
    run: (a) => unwrap(c[":id"].$put({ param: { id: a.id }, query: queryScope(a), json: entryBody(a) })),
  });
  register(ctx, {
    name: "arise_guardrail_set_enabled",
    operation: "guardrail_set_enabled",
    shape: { id, ...scopeShape, enabled: z.boolean() },
    normalize: normalizeScope,
    run: (a) => unwrap(c[":id"].$patch({ param: { id: a.id }, query: queryScope(a), json: { enabled: a.enabled } })),
  });
  register(ctx, {
    name: "arise_guardrail_delete",
    operation: "guardrail_delete",
    shape: { id, ...scopeShape },
    normalize: normalizeScope,
    run: (a) => unwrap(c[":id"].$delete({ param: { id: a.id }, query: queryScope(a) })),
  });
  register(ctx, {
    name: "arise_guardrail_test",
    operation: "guardrail_test",
    shape: { id, ...repoShape, point: z.string().optional(), input: object.optional(), labels: stringMap.optional() },
    run: ({ id: guardrail, repo, ...json }) => unwrap(c[":id"].test.$post({ param: { id: guardrail }, query: queryRepo({ repo }), json })),
  });
}
