import { expect, test } from "bun:test";
import { Telemetry } from "./telemetry.js";
import { captureTelemetry } from "./test-support.js";

test("a silent telemetry runs work without recording anything", async () => {
  const t = Telemetry.silent();
  const out = await t.scoped("x", { bindings: { quest_id: "q" }, attributes: { a: 1 } }, (span) => {
    span.set("b", true);
    t.log.info({}, "ignored");
    return Promise.resolve(7);
  });
  expect(out).toBe(7);
  expect(t.metrics.snapshot()).toEqual([]);
});

test("nested scopes merge bindings into child loggers and spans nest by name", async () => {
  const cap = captureTelemetry();
  await cap.telemetry.scoped("job.run", { bindings: { job_id: "j1", quest_id: "q1" }, attributes: { kind: "k" } }, async () => {
    await cap.telemetry.scoped("step.run", { bindings: { step_id: "s1", attempt: 2, labels: { team: "core" } } }, () => {
      cap.telemetry.log.info({ extra: 1 }, "inside");
      return Promise.resolve();
    });
    cap.telemetry.log.info({}, "outer");
  });
  cap.telemetry.log.info({}, "root");
  expect(cap.lines.find((l) => l.message === "inside")?.bindings).toEqual({
    job_id: "j1",
    quest_id: "q1",
    step_id: "s1",
    attempt: 2,
    labels: { team: "core" },
  });
  expect(cap.lines.find((l) => l.message === "outer")?.bindings).toEqual({ job_id: "j1", quest_id: "q1" });
  expect(cap.lines.find((l) => l.message === "root")?.bindings).toEqual({});
  expect(cap.spans.map((s) => s.name)).toEqual(["step.run", "job.run"]);
  expect(cap.spans.find((s) => s.name === "job.run")?.attributes).toEqual({ kind: "k" });
});

test("concurrent scopes do not leak bindings into each other", async () => {
  const cap = captureTelemetry();
  const gate = Promise.withResolvers<void>();
  const a = cap.telemetry.within({ quest_id: "a" }, async () => {
    await gate.promise;
    cap.telemetry.log.info({}, "from a");
  });
  const b = cap.telemetry.within({ quest_id: "b" }, () => {
    cap.telemetry.log.info({}, "from b");
    gate.resolve();
    return Promise.resolve();
  });
  await Promise.all([a, b]);
  expect(cap.lines.find((l) => l.message === "from a")?.bindings).toEqual({ quest_id: "a" });
  expect(cap.lines.find((l) => l.message === "from b")?.bindings).toEqual({ quest_id: "b" });
});

test("a failing scope records the error on the span and rethrows", async () => {
  const cap = captureTelemetry();
  await expect(cap.telemetry.scoped("boom", {}, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(cap.spans[0]?.error).toBe("no");
});
