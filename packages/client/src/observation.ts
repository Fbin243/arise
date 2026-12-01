import { ApiError, type ApiClient, unwrap } from "./api.js";
import { ObservationFrames, type ObservationEvent } from "./observation-frames.js";
import { requireUpgradeCapability } from "./upgrade.js";

export interface ObservationOptions {
  timeoutSec?: number;
  maxEvents?: number;
  signal?: AbortSignal;
}

export interface LogObservationOptions extends ObservationOptions {
  level?: "trace" | "debug" | "info" | "warn" | "error" | "fatal";
}

export interface ObservationSummary {
  type: "summary";
  count: number;
  truncated: boolean;
  timedOut: boolean;
}

export type ObservationFrame = ObservationEvent | ObservationSummary;

interface ObservationReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
  releaseLock(): void;
}

interface ObservationResponse {
  ok: boolean;
  status: number;
  body: { getReader(): ObservationReader } | null;
}

function boundedInteger(value: number, maximum: number, name: string): number {
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new ApiError(`${name} must be an integer from 1 to ${String(maximum)}`, 422);
  }
  return value;
}

async function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  const cancelled = Promise.withResolvers<T>();
  const abort = () => cancelled.reject(new ApiError("Observation cancelled", 499));
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([operation, cancelled.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

async function openStream(open: (signal: AbortSignal) => Promise<ObservationResponse>, signal: AbortSignal): Promise<ObservationResponse> {
  const response = await open(signal);
  if (signal.aborted) {
    if (response.body !== null) await closeReader(response.body.getReader(), signal);
    throw new ApiError("Observation cancelled", 499);
  }
  return response;
}

async function closeReader(reader: ObservationReader, signal: AbortSignal): Promise<void> {
  const deadline = AbortSignal.timeout(50);
  try {
    await abortable(reader.cancel(), deadline);
  } catch (error) {
    const expectedAbort = signal.aborted && error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
    if (!deadline.aborted && !expectedAbort) throw new ApiError("Observation disconnected", 502);
  } finally {
    reader.releaseLock();
  }
}

async function readFrames(reader: ObservationReader, frames: ObservationFrames, signal: AbortSignal): Promise<boolean> {
  while (!signal.aborted) {
    const item = await abortable(reader.read(), signal);
    if (item.done || item.value === undefined) break;
    if (frames.push(item.value)) return true;
  }
  return false;
}

function checkFailure(error: unknown, deadline: AbortSignal, cancelled?: AbortSignal): void {
  if (cancelled?.aborted) throw new ApiError("Observation cancelled", 499);
  if (deadline.aborted) return;
  if (error instanceof ApiError) throw error;
  throw new ApiError("Observation disconnected", 502);
}

async function observe(
  open: (signal: AbortSignal) => Promise<ObservationResponse>,
  options: ObservationOptions,
  emit: (frame: ObservationFrame) => void,
): Promise<ObservationSummary> {
  const seconds = boundedInteger(options.timeoutSec ?? 5, 30, "timeoutSec");
  const frames = new ObservationFrames(boundedInteger(options.maxEvents ?? 100, 200, "maxEvents"), emit);
  const deadline = AbortSignal.timeout(seconds * 1000);
  const local = new AbortController();
  const signal = AbortSignal.any([local.signal, deadline, ...(options.signal ? [options.signal] : [])]);
  let reader: ObservationReader | undefined;
  let truncated = false;
  try {
    if (signal.aborted) throw new ApiError("Observation cancelled", 499);
    const response = await abortable(openStream(open, signal), signal);
    if (response.body !== null) reader = response.body.getReader();
    if (!response.ok) throw new ApiError(`Observation HTTP ${String(response.status)}`, response.status);
    if (reader === undefined) throw new ApiError("Event stream unavailable", 502);
    truncated = await readFrames(reader, frames, signal);
  } catch (error) {
    checkFailure(error, deadline, options.signal);
  } finally {
    try {
      if (reader !== undefined) await closeReader(reader, signal);
    } finally {
      local.abort();
    }
  }
  if (options.signal?.aborted) throw new ApiError("Observation cancelled", 499);
  const summary: ObservationSummary = { type: "summary", count: frames.count, truncated, timedOut: deadline.aborted };
  emit(summary);
  return summary;
}

export function observeEvents(api: ApiClient, options: ObservationOptions, emit: (frame: ObservationFrame) => void) {
  return observe((signal) => api.api.events.$get({}, { init: { signal, headers: { accept: "text/event-stream" } } }), options, emit);
}

export function observeLogs(api: ApiClient, options: LogObservationOptions, emit: (frame: ObservationFrame) => void) {
  return observe(
    (signal) =>
      api.api.logs.stream.$get(
        { query: options.level === undefined ? {} : { level: options.level } },
        { init: { signal, headers: { accept: "text/event-stream" } } },
      ),
    options,
    emit,
  );
}

export async function observeUpgradeEvents(
  api: ApiClient,
  operation: { id: string; after?: number },
  options: ObservationOptions,
  emit: (frame: ObservationFrame) => void,
) {
  if (!/^[A-Za-z0-9-]{3,64}$/.test(operation.id)) throw new ApiError("Invalid upgrade operation identifier", 422);
  if (operation.after !== undefined && (!Number.isSafeInteger(operation.after) || operation.after < 0)) {
    throw new ApiError("Invalid upgrade event cursor", 422);
  }
  return await observe(
    async (signal) => {
      await requireUpgradeCapability(api);
      const response = await api.api.upgrade.operations[":id"].events.$get(
        { param: { id: operation.id }, query: operation.after === undefined ? {} : { after: String(operation.after) } },
        { init: { signal, headers: { accept: "text/event-stream" } } },
      );
      if (!response.ok) await unwrap(response);
      return response;
    },
    options,
    emit,
  );
}
