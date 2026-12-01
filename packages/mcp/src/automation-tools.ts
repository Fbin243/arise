import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, object, queryRepo, register, repoShape, type ToolContext } from "./tools.js";

export function registerAutomationTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  register(ctx, { name: "arise_cron_list", operation: "cron_list", shape: {}, run: () => unwrap(c.cron.$get()) });
  register(ctx, {
    name: "arise_cron_run",
    operation: "cron_run",
    shape: { id },
    run: (a) => unwrap(c.cron[":id"].run.$post({ param: a })),
  });
  register(ctx, {
    name: "arise_cron_history",
    operation: "cron_history",
    shape: { id, limit: z.number().int().min(1).max(500).default(50) },
    run: (a) => unwrap(c.cron[":id"].runs.$get({ param: { id: a.id }, query: { limit: String(a.limit) } })),
  });
  register(ctx, { name: "arise_webhook_list", operation: "webhook_list", shape: {}, run: () => unwrap(c.webhooks.$get()) });
  register(ctx, {
    name: "arise_webhook_deliveries",
    operation: "webhook_deliveries",
    shape: { id, limit: z.number().int().min(1).max(500).default(50) },
    run: (a) => unwrap(c.webhooks[":id"].deliveries.$get({ param: { id: a.id }, query: { limit: String(a.limit) } })),
  });
  register(ctx, {
    name: "arise_webhook_validate",
    operation: "webhook_validate",
    shape: { id, ...repoShape },
    run: (a) => unwrap(c.webhooks[":id"].validate.$post({ param: { id: a.id }, query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_webhook_test",
    operation: "webhook_test",
    shape: { id, payload: z.json().optional(), headers: object.optional() },
    run: ({ id: webhook, ...json }) => unwrap(c.webhooks[":id"].test.$post({ param: { id: webhook }, json })),
  });
  register(ctx, {
    name: "arise_compiled_trigger_list",
    operation: "compiled_trigger_list",
    shape: {},
    run: () => unwrap(c["compiled-triggers"].$get()),
  });
  register(ctx, {
    name: "arise_channel_target_list",
    operation: "channel_target_list",
    shape: {},
    run: () => unwrap(c["channel-targets"].$get()),
  });
  register(ctx, {
    name: "arise_channel_result_list",
    operation: "channel_result_list",
    shape: {},
    run: () => unwrap(c["channel-results"].$get()),
  });
}
