import { observeEvents, observeLogs, type ObservationFrame, type ObservationSummary } from "@arise/client";
import { z } from "zod";
import { register, type ToolContext } from "./tools.js";

async function collect(read: (emit: (frame: ObservationFrame) => void) => Promise<ObservationSummary>) {
  const events: { event: string; data: unknown }[] = [];
  const summary = await read((frame) => {
    if (frame.type === "event") events.push({ event: frame.event, data: frame.data });
  });
  return { events, truncated: summary.truncated, timedOut: summary.timedOut };
}

export function registerObserveTools(ctx: ToolContext): void {
  const shape = {
    timeoutSec: z.number().int().min(1).max(30).default(5),
    maxEvents: z.number().int().min(1).max(200).default(100),
  };
  register(ctx, {
    name: "arise_events_observe",
    operation: "events_observe",
    shape,
    run: (input, signal) => collect((emit) => observeEvents(ctx.api, { ...input, signal }, emit)),
  });
  register(ctx, {
    name: "arise_daemon_logs_observe",
    operation: "daemon_logs_observe",
    shape: { ...shape, level: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).optional() },
    run: (input, signal) =>
      collect((emit) =>
        observeLogs(
          ctx.api,
          {
            timeoutSec: input.timeoutSec,
            maxEvents: input.maxEvents,
            ...(input.level === undefined ? {} : { level: input.level }),
            signal,
          },
          emit,
        ),
      ),
  });
}
