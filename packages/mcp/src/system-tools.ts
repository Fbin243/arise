import { unwrap } from "@arise/client";
import { z } from "zod";
import { register, type ToolContext } from "./tools.js";

export function registerSystemTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  register(ctx, { name: "arise_system_health", operation: "system_health", shape: {}, run: () => unwrap(c.health.$get()) });
  register(ctx, { name: "arise_system_status", operation: "system_status", shape: {}, run: () => unwrap(c.status.$get()) });
  for (const name of ["arise_system_stop", "arise_stop_all"]) {
    register(ctx, { name, operation: "system_stop", shape: {}, emergency: true, run: () => unwrap(c.stop.$post()) });
  }
  for (const name of ["arise_system_resume", "arise_resume"]) {
    register(ctx, { name, operation: "system_resume", shape: {}, run: () => unwrap(c.resume.$post()) });
  }
  register(ctx, { name: "arise_janitor_status", operation: "janitor_status", shape: {}, run: () => unwrap(c.janitor.$get()) });
  register(ctx, {
    name: "arise_janitor_dry_run",
    operation: "janitor_dry_run",
    shape: {},
    run: () => unwrap(c.janitor["dry-run"].$post()),
  });
  register(ctx, { name: "arise_janitor_run", operation: "janitor_run", shape: {}, run: () => unwrap(c.janitor.run.$post()) });
  register(ctx, { name: "arise_daemon_restart", operation: "daemon_restart", shape: {}, run: () => unwrap(c.restart.$post()) });
  register(ctx, {
    name: "arise_doctor_get",
    operation: "doctor_get",
    shape: { cached: z.boolean().optional() },
    run: (a) => unwrap(c.health.doctor.$get({ query: a.cached === undefined ? {} : { cached: a.cached ? "1" : "0" } })),
  });
  register(ctx, { name: "arise_doctor_scan", operation: "doctor_scan", shape: {}, run: () => unwrap(c.health.doctor.scan.$post()) });
  register(ctx, { name: "arise_doctor_quests", operation: "doctor_quests", shape: {}, run: () => unwrap(c.health.doctor.quests.$get()) });
  register(ctx, {
    name: "arise_metrics_get",
    operation: "metrics_get",
    shape: { format: z.enum(["json", "prometheus"]).optional() },
    run: async (a) => {
      const response = await c.metrics.$get({ query: { format: a.format ?? "json" } });
      if (!response.ok) return unwrap(Promise.resolve(response));
      return a.format === "prometheus" ? { text: await response.text() } : response.json();
    },
  });
  for (const name of ["arise_model_list", "arise_models"]) {
    register(ctx, { name, operation: "model_list", shape: {}, run: () => unwrap(c.models.$get()) });
  }
  register(ctx, { name: "arise_model_prices_get", operation: "model_prices_get", shape: {}, run: () => unwrap(c["model-prices"].$get()) });
  register(ctx, { name: "arise_provider_list", operation: "provider_list", shape: {}, run: () => unwrap(c.providers.$get()) });
}
