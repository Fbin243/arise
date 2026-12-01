import { createMiddleware } from "hono/factory";
import { type MaintenanceGate, blockedDuringMaintenance } from "../app/maintenance.js";

export const RETRY_AFTER_SECONDS = 5;

export function maintenanceGuard(gate: () => MaintenanceGate) {
  return createMiddleware(async (c, next) => {
    if (gate().active && blockedDuringMaintenance(c.req.method, c.req.path)) {
      c.header("retry-after", String(RETRY_AFTER_SECONDS));
      return c.json(
        { error: "the daemon is in maintenance for an upgrade; retry shortly", code: "maintenance", retryAfter: RETRY_AFTER_SECONDS },
        503,
      );
    }
    return await next();
  });
}
