import { ApiError, redactDiagnostics, unwrap } from "@arise/client";
import { z } from "zod";
import { id, object, queryScope, register, repoShape, scopeShape, type ToolContext } from "./tools.js";
import { consumePrivate, secretReference } from "./private-input.js";
import { entryBody, normalizeEntry } from "./registry-tools.js";

export function registerOpsTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  register(ctx, { name: "arise_config_schema", operation: "config_schema", shape: {}, run: () => unwrap(c.config.schema.$get()) });
  register(ctx, {
    name: "arise_config_get",
    operation: "config_get",
    shape: scopeShape,
    run: (a) => unwrap(c.config.$get({ query: queryScope(a) })),
  });
  register(ctx, {
    name: "arise_config_set",
    operation: "config_set",
    shape: { ...scopeShape, raw: z.string().optional(), value: object.optional() },
    normalize: normalizeEntry,
    run: (a) => unwrap(c.config.$put({ query: queryScope(a), json: entryBody(a) })),
  });
  register(ctx, {
    name: "arise_daemon_logs_get",
    operation: "daemon_logs_get",
    shape: {
      tail: z.number().int().min(1).max(5000).default(200),
      level: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).optional(),
    },
    run: async ({ tail, ...query }) => redactDiagnostics(await unwrap(c.logs.$get({ query: { ...query, tail: String(tail) } }))),
  });
  register(ctx, {
    name: "arise_analytics_get",
    operation: "analytics_get",
    shape: { from: z.string().optional(), to: z.string().optional(), groupBy: z.string().optional(), ...repoShape },
    run: (query) => unwrap(c.analytics.$get({ query })),
  });
  register(ctx, {
    name: "arise_session_list",
    operation: "session_list",
    shape: { q: z.string().optional(), questId: id.optional(), ...repoShape, limit: z.number().int().min(1).max(500).default(100) },
    run: ({ limit, ...query }) => unwrap(c.sessions.$get({ query: { ...query, limit: String(limit) } })),
  });
  registerKeyTools(ctx);
}

function registerKeyTools(ctx: ToolContext): void {
  const c = ctx.api.api.keys;
  register(ctx, { name: "arise_key_list", operation: "key_list", shape: {}, run: () => unwrap(c.$get()) });
  register(ctx, {
    name: "arise_key_delete",
    operation: "key_delete",
    shape: { name: id },
    run: (a) => unwrap(c[":name"].$delete({ param: a })),
  });
  register(ctx, {
    name: "arise_key_set",
    operation: "key_set",
    shape: { name: id, secretRef: secretReference },
    run: async (a) => {
      try {
        const value = await consumePrivate(ctx, a.secretRef);
        const result = await unwrap(c[":name"].$put({ param: { name: a.name }, json: { value } }));
        return { ok: true, name: a.name, created: result.created };
      } catch (error) {
        throw new ApiError("Private credential operation failed; use dashboard", error instanceof ApiError ? error.status : 403);
      }
    },
  });
}
