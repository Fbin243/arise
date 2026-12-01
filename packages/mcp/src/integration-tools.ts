import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, normalizeScope, object, queryRepo, queryScope, register, repoShape, scopeShape, type ToolContext } from "./tools.js";

export function registerIntegrationTools(ctx: ToolContext): void {
  const c = ctx.api.api.integrations;
  register(ctx, {
    name: "arise_integration_list",
    operation: "integration_list",
    shape: repoShape,
    run: (a) => unwrap(c.$get({ query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_integration_get",
    operation: "integration_get",
    shape: { id, ...repoShape },
    run: (a) => unwrap(c[":id"].$get({ param: { id: a.id }, query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_integration_set_enabled",
    operation: "integration_set_enabled",
    shape: { id, ...scopeShape, enabled: z.boolean() },
    normalize: normalizeScope,
    run: (a) => unwrap(c[":id"].$patch({ param: { id: a.id }, query: queryScope(a), json: { enabled: a.enabled } })),
  });
  register(ctx, {
    name: "arise_integration_config_set",
    operation: "integration_config_set",
    shape: { id, ...scopeShape, value: object },
    normalize: normalizeScope,
    run: (a) => unwrap(c[":id"].config.$put({ param: { id: a.id }, query: queryScope(a), json: { value: a.value } })),
  });
}
