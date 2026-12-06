import { observeEvents, observeLogs, type LogObservationOptions, type ObservationFrame } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { beginStreamOutput, CliError, writeStreamFrame } from "./output.js";

const streamArgs = {
  follow: { type: "boolean", description: "Observe a bounded live stream", default: false },
  timeout: { type: "string", description: "Observation deadline in seconds (1..30)", default: "5", rejectOptionLikeValue: true },
  "max-events": { type: "string", description: "Maximum event frames (1..200)", default: "100", rejectOptionLikeValue: true },
} as const;

export const logObservationArgs = {
  ...streamArgs,
  level: { type: "string", description: "Minimum log level", rejectOptionLikeValue: true },
} as const;

function options(args: { follow: boolean; timeout: string; "max-events": string }): LogObservationOptions {
  if (!args.follow) throw new CliError("INVALID_ARGUMENT", "Live observation requires --follow");
  return { timeoutSec: Number(args.timeout), maxEvents: Number(args["max-events"]) };
}

function level(value: string | undefined): LogObservationOptions["level"] {
  if (
    value === undefined ||
    value === "trace" ||
    value === "debug" ||
    value === "info" ||
    value === "warn" ||
    value === "error" ||
    value === "fatal"
  ) {
    return value;
  }
  throw new CliError("INVALID_ARGUMENT", "level must be trace, debug, info, warn, error or fatal");
}

export async function runObservation(run: (signal: AbortSignal, emit: (frame: ObservationFrame) => void) => Promise<unknown>) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  beginStreamOutput();
  try {
    await run(controller.signal, writeStreamFrame);
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
  }
}

export function eventCommand(client: Pick<AriseApi, "hc">) {
  return defineCommand({
    meta: { name: "events", description: "Observe authenticated activity events as bounded NDJSON" },
    args: streamArgs,
    async run({ args }) {
      await runObservation((signal, emit) => observeEvents(client.hc, { ...options(args), signal }, emit));
    },
  });
}

export function logStreamCommand(client: Pick<AriseApi, "hc">) {
  return defineCommand({
    meta: { name: "stream", description: "Observe authenticated daemon logs as bounded NDJSON" },
    args: logObservationArgs,
    async run({ args }) {
      await runLogObservation(client, args);
    },
  });
}

export async function runLogObservation(
  client: Pick<AriseApi, "hc">,
  args: { follow: boolean; timeout: string; "max-events": string; level?: string | undefined },
) {
  await runObservation((signal, emit) => {
    const selected = level(args.level);
    return observeLogs(client.hc, { ...options(args), ...(selected === undefined ? {} : { level: selected }), signal }, emit);
  });
}
