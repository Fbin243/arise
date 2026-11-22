import { Metrics } from "./metrics.js";
import { Telemetry } from "./telemetry.js";
import type { LogBindings, LogSink, SpanAttributes, SpanHandle, SpanValue, TraceSink } from "./types.js";

export interface CapturedLine {
  level: string;
  message: string;
  fields: Record<string, unknown>;
  bindings: LogBindings;
}

export interface CapturedSpan {
  name: string;
  attributes: SpanAttributes;
  error?: string;
}

export interface Capture {
  telemetry: Telemetry;
  lines: CapturedLine[];
  spans: CapturedSpan[];
}

function sinkOf(lines: CapturedLine[], bindings: LogBindings): LogSink {
  const write = (level: string) => (fields: Record<string, unknown>, message: string) => {
    lines.push({ level, message, fields, bindings });
  };
  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    child: (more) => sinkOf(lines, { ...bindings, ...more }),
  };
}

export function captureTelemetry(): Capture {
  const lines: CapturedLine[] = [];
  const spans: CapturedSpan[] = [];
  const trace: TraceSink = {
    async span(name, attributes, run) {
      const entry: CapturedSpan = { name, attributes: { ...attributes } };
      const handle: SpanHandle = {
        set(key: string, value: SpanValue) {
          entry.attributes[key] = value;
        },
        fail(message: string) {
          entry.error = message;
        },
      };
      try {
        return await run(handle);
      } catch (e) {
        entry.error = e instanceof Error ? e.message : String(e);
        throw e;
      } finally {
        spans.push(entry);
      }
    },
  };
  return { telemetry: new Telemetry({ log: sinkOf(lines, {}), trace }, new Metrics()), lines, spans };
}
