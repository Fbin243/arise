import { type MetricFamily, storeMetrics } from "@arise/core";
import { Hono } from "hono";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { renderPrometheus } from "../infra/prometheus.js";
import { valid } from "./validate.js";

const metricsQuery = z.object({ format: z.enum(["json", "prometheus"]).default("json") });

export function collectMetrics(engine: QuestService, now: number = Date.now()): MetricFamily[] {
  return [...engine.telemetry.metrics.snapshot(), ...storeMetrics(engine.store, now)];
}

export function metricsRoutes(engine: QuestService) {
  return new Hono().get("/metrics", valid("query", metricsQuery), (c) => {
    const families = collectMetrics(engine);
    if (c.req.valid("query").format === "prometheus") {
      return c.text(renderPrometheus(families), 200, { "content-type": "text/plain; version=0.0.4; charset=utf-8" });
    }
    return c.json({ families }, 200);
  });
}
