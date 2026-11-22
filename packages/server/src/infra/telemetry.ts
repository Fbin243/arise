import { type Span, SpanStatusCode, type Tracer, trace } from "@opentelemetry/api";
import type { LogBindings, LogSink, SpanAttributes, SpanHandle, SpanValue, TraceSink } from "@arise/core";
import type pino from "pino";

export function pinoSink(logger: pino.Logger): LogSink {
  return {
    debug: (fields, message) => logger.debug(fields, message),
    info: (fields, message) => logger.info(fields, message),
    warn: (fields, message) => logger.warn(fields, message),
    error: (fields, message) => logger.error(fields, message),
    child: (bindings: LogBindings) => pinoSink(logger.child(bindings)),
  };
}

function handleOf(span: Span): SpanHandle {
  return {
    set: (key: string, value: SpanValue) => {
      span.setAttribute(key, value);
    },
    fail: (message: string) => {
      span.setStatus({ code: SpanStatusCode.ERROR, message });
    },
  };
}

function problemOf(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

export function otelTraceSink(tracer: Tracer = trace.getTracer("arise")): TraceSink {
  return {
    span<T>(name: string, attributes: SpanAttributes, run: (span: SpanHandle) => Promise<T>): Promise<T> {
      return tracer.startActiveSpan(name, { attributes }, async (span) => {
        try {
          return await run(handleOf(span));
        } catch (e) {
          const problem = problemOf(e);
          span.recordException(problem);
          span.setStatus({ code: SpanStatusCode.ERROR, message: problem.message });
          throw e;
        } finally {
          span.end();
        }
      });
    },
  };
}
