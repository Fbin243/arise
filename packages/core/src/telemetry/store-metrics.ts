import type { Store } from "../store/index.js";
import type { MetricFamily } from "./metrics.js";

export function storeMetrics(store: Store, now: number = Date.now()): MetricFamily[] {
  const cost = store.costs.byDimension();
  const series = (pick: (row: (typeof cost)[number]) => number) =>
    cost.map((row) => ({ labels: { agent: row.agent, model: row.model, label: row.label }, value: pick(row) }));
  return [
    {
      name: "arise_queue_depth",
      help: "Jobs in the durable queue, by kind and state (ready, scheduled, running, failed).",
      kind: "gauge",
      samples: store.jobs.depth(now).map((row) => ({
        name: "arise_queue_depth",
        labels: { kind: row.kind, state: row.state },
        value: row.count,
      })),
    },
    {
      name: "arise_cost_usd_total",
      help: "Agent spend in USD by agent, model and quest label; a quest with several labels is counted under each.",
      kind: "counter",
      samples: series((row) => row.usd).map((s) => ({ name: "arise_cost_usd_total", ...s })),
    },
    {
      name: "arise_cost_tokens_total",
      help: "Agent tokens by agent, model and quest label; a quest with several labels is counted under each.",
      kind: "counter",
      samples: series((row) => row.tokens).map((s) => ({ name: "arise_cost_tokens_total", ...s })),
    },
  ];
}
