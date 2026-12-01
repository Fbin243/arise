import { ApiError, unwrap } from "@arise/client";
import { z } from "zod";
import { id, object, register, type ToolContext } from "./tools.js";

export function registerWatchTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  for (const name of ["arise_watcher_list", "arise_watchers"]) {
    register(ctx, { name, operation: "watcher_list", shape: {}, run: () => unwrap(c.watchers.$get()) });
  }
  register(ctx, {
    name: "arise_watch_list",
    operation: "watch_list",
    shape: {
      all: z.boolean().optional(),
      status: z.enum(["active", "stopped", "expired", "failed"]).optional(),
      quest: id.optional(),
      watcher: id.optional(),
    },
    run: ({ all, ...query }) =>
      unwrap(c.watches.$get({ query: { ...query, status: query.status ?? (all === true ? undefined : "active") } })),
  });
  register(ctx, {
    name: "arise_watch_add",
    operation: "watch_add",
    risk: "X",
    shape: {
      watcher: id,
      params: object.optional(),
      origin: id.default("agent"),
      ttlMin: z.number().positive().optional(),
      quest: id.optional(),
      session: id.optional(),
      every: id.optional(),
      deliver: z.array(id).optional(),
    },
    normalize: (a) => {
      if (a.quest !== undefined && a.session !== undefined) throw new ApiError("quest and session are mutually exclusive", 400);
      return Promise.resolve(a);
    },
    run: (a) => unwrap(c.watches.$post({ json: a })),
  });
  register(ctx, {
    name: "arise_watch_get",
    operation: "watch_get",
    shape: { id },
    run: (a) => unwrap(c.watches[":id"].$get({ param: a })),
  });
  register(ctx, {
    name: "arise_watch_remove",
    operation: "watch_remove",
    shape: { id },
    run: (a) => unwrap(c.watches[":id"].$delete({ param: a })),
  });
  register(ctx, {
    name: "arise_watch_run",
    operation: "watch_run",
    shape: { id },
    run: (a) => unwrap(c.watches[":id"].run.$post({ param: a })),
  });
  register(ctx, {
    name: "arise_watch_reset",
    operation: "watch_reset",
    shape: { id },
    run: (a) => unwrap(c.watches[":id"].reset.$post({ param: a })),
  });
  register(ctx, {
    name: "arise_watch_resume",
    operation: "watch_resume",
    shape: { id, ttlMin: z.number().positive().optional() },
    run: ({ id: watch, ...json }) => unwrap(c.watches[":id"].resume.$post({ param: { id: watch }, json })),
  });
  register(ctx, {
    name: "arise_watch_history",
    operation: "watch_history",
    shape: { id, limit: z.number().int().min(1).max(500).default(50) },
    run: (a) => unwrap(c.watches[":id"].runs.$get({ param: { id: a.id }, query: { limit: String(a.limit) } })),
  });
}
