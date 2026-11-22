import { expect, test } from "bun:test";
import pino from "pino";
import { otelTraceSink, pinoSink } from "./telemetry.js";

function capture() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino({ level: "debug" }, { write: (chunk: string) => void lines.push(JSON.parse(chunk)) });
  return { lines, sink: pinoSink(logger) };
}

test("child sinks stamp every pino line with the correlation fields", () => {
  const { lines, sink } = capture();
  const child = sink.child({ quest_id: "q1", labels: { team: "core" } }).child({ step_id: "s1", attempt: 2, run_id: "r1", job_id: "j1" });
  child.info({ extra: 1 }, "hello");
  child.debug({}, "d");
  child.warn({}, "w");
  child.error({}, "e");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toMatchObject({
    msg: "hello",
    extra: 1,
    quest_id: "q1",
    labels: { team: "core" },
    step_id: "s1",
    attempt: 2,
    run_id: "r1",
    job_id: "j1",
  });
  expect(lines.map((l) => l["level"])).toEqual([30, 20, 40, 50]);
});

test("without a registered tracer provider spans are harmless no-ops", async () => {
  const out = await otelTraceSink().span("job.run", { a: 1 }, (span) => {
    span.set("b", "x");
    span.fail("ignored");
    return Promise.resolve(5);
  });
  expect(out).toBe(5);
  await expect(otelTraceSink().span("x", {}, () => Promise.reject("plain"))).rejects.toBe("plain");
});
