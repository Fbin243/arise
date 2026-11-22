import { expect, test } from "bun:test";
import { Store } from "../store/index.js";
import { storeMetrics } from "./store-metrics.js";

test("queue depth and cost come from the durable tables", () => {
  const store = new Store();
  store.quests.insert({ id: "q1", repoId: null, title: "t", prompt: "p", pipeline: "pa", at: 1 });
  store.labels.set("q1", "team", "core");
  store.costs.add({ questId: "q1", agent: "writer", usd: 1.5, tokens: 100, model: "m" });
  store.jobs.enqueue({ kind: "trigger.run", payload: {}, runAt: 1 });
  store.jobs.enqueue({ kind: "trigger.run", payload: {}, runAt: 900 });
  const families = storeMetrics(store, 10);
  const byName = new Map(families.map((f) => [f.name, f]));
  expect(byName.get("arise_queue_depth")?.samples).toEqual([
    { name: "arise_queue_depth", labels: { kind: "trigger.run", state: "ready" }, value: 1 },
    { name: "arise_queue_depth", labels: { kind: "trigger.run", state: "scheduled" }, value: 1 },
  ]);
  expect(byName.get("arise_cost_usd_total")?.samples).toEqual([
    { name: "arise_cost_usd_total", labels: { agent: "writer", model: "m", label: "team=core" }, value: 1.5 },
  ]);
  expect(byName.get("arise_cost_tokens_total")?.samples[0]?.value).toBe(100);
  store.close();
});
