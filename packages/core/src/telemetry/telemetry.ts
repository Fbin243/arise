import { AsyncLocalStorage } from "node:async_hooks";
import { Metrics } from "./metrics.js";
import type { LogBindings, LogSink, ScopeOptions, SpanHandle, TelemetrySinks, TraceSink } from "./types.js";

const QUIET_LOG: LogSink = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => QUIET_LOG,
};

const QUIET_SPAN: SpanHandle = { set: () => undefined, fail: () => undefined };

const QUIET_TRACE: TraceSink = {
  span: (_name, _attributes, run) => run(QUIET_SPAN),
};

export class Telemetry {
  readonly metrics: Metrics;
  private readonly current = new AsyncLocalStorage<LogSink>();

  constructor(
    private readonly sinks: TelemetrySinks,
    metrics: Metrics = new Metrics(),
  ) {
    this.metrics = metrics;
  }

  static silent(): Telemetry {
    return new Telemetry({ log: QUIET_LOG, trace: QUIET_TRACE });
  }

  get log(): LogSink {
    return this.current.getStore() ?? this.sinks.log;
  }

  within<T>(bindings: LogBindings, run: () => Promise<T>): Promise<T> {
    return this.current.run(this.log.child(bindings), run);
  }

  scoped<T>(name: string, options: ScopeOptions, run: (span: SpanHandle) => Promise<T>): Promise<T> {
    return this.within(options.bindings ?? {}, () => this.sinks.trace.span(name, options.attributes ?? {}, run));
  }
}
