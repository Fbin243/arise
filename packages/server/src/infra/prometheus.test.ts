import { expect, test } from "bun:test";
import { renderPrometheus } from "./prometheus.js";

test("renders help, type and labelled samples in the text exposition format", () => {
  const text = renderPrometheus([
    {
      name: "arise_jobs_total",
      help: "Jobs.\nSecond line",
      kind: "counter",
      samples: [
        { name: "arise_jobs_total", labels: { kind: 'a"b', outcome: "ok" }, value: 3 },
        { name: "arise_jobs_total", labels: {}, value: 1 },
      ],
    },
  ]);
  expect(text).toBe(
    [
      "# HELP arise_jobs_total Jobs.\\nSecond line",
      "# TYPE arise_jobs_total counter",
      'arise_jobs_total{kind="a\\"b",outcome="ok"} 3',
      "arise_jobs_total 1",
      "",
    ].join("\n"),
  );
});

test("an empty registry renders as a single newline", () => {
  expect(renderPrometheus([])).toBe("\n");
});
