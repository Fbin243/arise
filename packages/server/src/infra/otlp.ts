import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, type SpanExporter, TracerProvider } from "@opentelemetry/sdk-trace";

export interface OtlpSettings {
  enabled: boolean;
  endpoint?: string | undefined;
  serviceName: string;
  headerEnv: Record<string, string>;
}

export interface OtlpHandle {
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

export interface OtlpOptions {
  lookup: (name: string) => string | undefined;
  exporter?: SpanExporter;
}

function headersOf(headerEnv: Record<string, string>, lookup: (name: string) => string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [header, name] of Object.entries(headerEnv)) {
    const value = lookup(name);
    if (value !== undefined) headers[header] = value;
  }
  return headers;
}

export function startOtlp(settings: OtlpSettings, options: OtlpOptions): OtlpHandle | undefined {
  if (!settings.enabled) return undefined;
  const exporter =
    options.exporter ??
    new OTLPTraceExporter({
      ...(settings.endpoint === undefined ? {} : { url: settings.endpoint }),
      headers: headersOf(settings.headerEnv, options.lookup),
    });
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": settings.serviceName }),
    spanProcessors: [new BatchSpanProcessor({ exporter })],
  });
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  trace.setGlobalTracerProvider(provider);
  return {
    flush: () => provider.forceFlush(),
    async shutdown() {
      await provider.shutdown();
      manager.disable();
      trace.disable();
      context.disable();
    },
  };
}
