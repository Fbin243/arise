import { observeUpgradeEvents, requireUpgradeCapability, unwrap, type ObservationFrame } from "@arise/client";
import { z } from "zod";
import { register, type ToolContext } from "./tools.js";

const channel = z.enum(["stable", "prerelease"]).optional();
const operationId = z.string().regex(/^[A-Za-z0-9-]{3,64}$/);
const token = z.string().min(1).max(128);

export function registerUpgradeTools(ctx: ToolContext): void {
  const api = ctx.api.api;
  const gated = async <T>(run: () => Promise<T>): Promise<T> => {
    await requireUpgradeCapability(ctx.api);
    return run();
  };
  register(ctx, { name: "arise_daemon_version", operation: "daemon_version", shape: {}, run: () => unwrap(api.version.$get()) });
  register(ctx, {
    name: "arise_upgrade_check",
    operation: "upgrade_check",
    shape: { channel, refresh: z.boolean().optional() },
    run: (input) =>
      gated(() =>
        unwrap(
          api.upgrade.check.$get({
            query: {
              ...(input.channel === undefined ? {} : { channel: input.channel }),
              ...(input.refresh === undefined ? {} : { refresh: input.refresh ? "true" : "false" }),
            },
          }),
        ),
      ),
  });
  register(ctx, {
    name: "arise_upgrade_inspect",
    operation: "upgrade_inspect",
    shape: { target: z.string().trim().min(1).optional(), channel, preview: z.boolean().optional() },
    run: (input) => gated(() => unwrap(api.upgrade.inspect.$post({ json: input }))),
  });
  register(ctx, {
    name: "arise_upgrade_apply",
    operation: "upgrade_apply",
    shape: { inspectionToken: token, confirm: token, idempotencyKey: token },
    run: (input) => gated(() => unwrap(api.upgrade.apply.$post({ json: input }))),
  });
  register(ctx, {
    name: "arise_upgrade_operation_get",
    operation: "upgrade_operation_get",
    shape: { id: operationId },
    run: ({ id }) => gated(() => unwrap(api.upgrade.operations[":id"].$get({ param: { id } }))),
  });
  register(ctx, {
    name: "arise_upgrade_operation_cancel",
    operation: "upgrade_operation_cancel",
    shape: { id: operationId },
    run: ({ id }) => gated(() => unwrap(api.upgrade.operations[":id"].cancel.$post({ param: { id }, json: {} }))),
  });
  register(ctx, {
    name: "arise_upgrade_events_observe",
    operation: "upgrade_events_observe",
    shape: {
      id: operationId,
      after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
      timeoutSec: z.number().int().min(1).max(30).default(5),
      maxEvents: z.number().int().min(1).max(200).default(100),
    },
    run: async (input, signal) => {
      const frames: ObservationFrame[] = [];
      const summary = await observeUpgradeEvents(
        ctx.api,
        { id: input.id, ...(input.after === undefined ? {} : { after: input.after }) },
        { timeoutSec: input.timeoutSec, maxEvents: input.maxEvents, signal },
        (frame) => frames.push(frame),
      );
      return { events: frames.filter((frame) => frame.type === "event"), ...summary };
    },
  });
}
