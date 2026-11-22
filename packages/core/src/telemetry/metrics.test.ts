import { expect, test } from "bun:test";
import { METRICS, Metrics } from "./metrics.js";

test("counters keep one series per label set regardless of key order", () => {
  const m = new Metrics();
  m.count(METRICS.jobs, { kind: "a", outcome: "ok" });
  m.count(METRICS.jobs, { outcome: "ok", kind: "a" }, 2);
  m.count(METRICS.jobs, { kind: "a", outcome: "failed" });
  const family = m.snapshot().find((f) => f.name === "arise_jobs_total");
  expect(family?.samples).toEqual([
    { name: "arise_jobs_total", labels: { kind: "a", outcome: "ok" }, value: 3 },
    { name: "arise_jobs_total", labels: { kind: "a", outcome: "failed" }, value: 1 },
  ]);
});

test("histograms expose cumulative buckets, sum and count", () => {
  const m = new Metrics();
  m.observe(METRICS.jobRun, { kind: "a" }, 0.05);
  m.observe(METRICS.jobRun, { kind: "a" }, 2);
  const samples = m.snapshot().find((f) => f.name === "arise_job_run_seconds")?.samples ?? [];
  const bucket = (le: string) => samples.find((s) => s.name.endsWith("_bucket") && s.labels["le"] === le)?.value;
  expect(bucket("0.01")).toBe(0);
  expect(bucket("0.05")).toBe(1);
  expect(bucket("5")).toBe(2);
  expect(bucket("+Inf")).toBe(2);
  expect(samples.find((s) => s.name.endsWith("_sum"))?.value).toBeCloseTo(2.05);
  expect(samples.find((s) => s.name.endsWith("_count"))?.value).toBe(2);
});

test("an untouched registry has nothing to report", () => {
  expect(new Metrics().snapshot()).toEqual([]);
});
