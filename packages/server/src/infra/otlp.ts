import { context, trace } from "@opentelemetry/api";
import type { SpanExporter } from "@opentelemetry/sdk-trace";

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

export async function startOtlp(settings: OtlpSettings, options: OtlpOptions): Promise<OtlpHandle | undefined> {
  if (!settings.enabled) return undefined;
  const [{ AsyncLocalStorageContextManager }, { OTLPTraceExporter }, { resourceFromAttributes }, { BatchSpanProcessor, TracerProvider }] =
    await Promise.all([
      import("@opentelemetry/context-async-hooks"),
      import("@opentelemetry/exporter-trace-otlp-http"),
      import("@opentelemetry/resources"),
      import("@opentelemetry/sdk-trace"),
    ]);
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
