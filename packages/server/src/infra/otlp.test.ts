import { afterEach, expect, test } from "bun:test";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { type OtlpHandle, startOtlp } from "./otlp.js";
import { otelTraceSink } from "./telemetry.js";

let handle: OtlpHandle | undefined;

afterEach(async () => {
  await handle?.shutdown();
  handle = undefined;
});

test("nothing is installed unless the user enables otlp", async () => {
  expect(await startOtlp({ enabled: false, serviceName: "arise", headerEnv: {} }, { lookup: () => undefined })).toBeUndefined();
});

test("spans nest and carry attributes once an exporter is enabled", async () => {
  const exporter = new InMemorySpanExporter();
  handle = await startOtlp({ enabled: true, serviceName: "arise-test", headerEnv: {} }, { lookup: () => undefined, exporter });
  const sink = otelTraceSink();
  await sink.span("job.run", { "job.kind": "k" }, async () => {
    await sink.span("step.run", { "step.id": "s" }, (span) => {
      span.set("step.outcome", "success");
      return Promise.resolve();
    });
  });
  await expect(sink.span("agent.run", {}, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  await handle?.flush();
  const spans = exporter.getFinishedSpans();
  const byName = new Map(spans.map((s) => [s.name, s]));
  const job = byName.get("job.run");
  const step = byName.get("step.run");
  expect(step?.parentSpanContext?.spanId).toBe(job?.spanContext().spanId);
  expect(step?.attributes["step.outcome"]).toBe("success");
  expect(byName.get("agent.run")?.status.message).toBe("boom");
  expect(byName.get("agent.run")?.events.some((e) => e.name === "exception")).toBe(true);
});

test("otlp posts spans to the configured endpoint with headers from the environment", async () => {
  const seen: { path: string; auth: string | null; body: string }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      seen.push({ path: new URL(req.url).pathname, auth: req.headers.get("authorization"), body: await req.text() });
      return new Response("{}", { headers: { "content-type": "application/json" } });
    },
  });
  try {
    handle = await startOtlp(
      {
        enabled: true,
        endpoint: `http://127.0.0.1:${String(server.port)}/v1/traces`,
        serviceName: "arise-wire",
        headerEnv: { authorization: "TOKEN" },
      },
      { lookup: (name) => (name === "TOKEN" ? "Bearer t" : undefined) },
    );
    await otelTraceSink().span("script.exec", { "script.path": "/x" }, () => Promise.resolve());
    await handle?.flush();
  } finally {
    await server.stop(true);
  }
  expect(seen).toHaveLength(1);
  expect(seen[0]?.path).toBe("/v1/traces");
  expect(seen[0]?.auth).toBe("Bearer t");
  expect(seen[0]?.body).toContain("script.exec");
  expect(seen[0]?.body).toContain("arise-wire");
});
