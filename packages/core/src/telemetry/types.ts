export interface LogBindings {
  labels?: Record<string, string>;
  quest_id?: string;
  step_id?: string;
  attempt?: number;
  run_id?: string;
  job_id?: string;
}

export interface LogSink {
  debug(fields: Record<string, unknown>, message: string): void;
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
  child(bindings: LogBindings): LogSink;
}

export type SpanValue = string | number | boolean;
export type SpanAttributes = Record<string, SpanValue>;

export interface SpanHandle {
  set(key: string, value: SpanValue): void;
  fail(message: string): void;
}

export interface TraceSink {
  span<T>(name: string, attributes: SpanAttributes, run: (span: SpanHandle) => Promise<T>): Promise<T>;
}

export interface TelemetrySinks {
  log: LogSink;
  trace: TraceSink;
}

export interface ScopeOptions {
  bindings?: LogBindings;
  attributes?: SpanAttributes;
}
