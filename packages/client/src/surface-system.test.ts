import { expect, test } from "bun:test";
import { systemSurface } from "./surface-system.js";

test("janitor discovery distinguishes status, non-mutating preview and destructive reconciliation", () => {
  expect(systemSurface.janitor_status).toEqual({ method: "GET", path: "/api/janitor", risk: "R" });
  expect(systemSurface.janitor_dry_run).toEqual({ method: "POST", path: "/api/janitor/dry-run", risk: "N" });
  expect(systemSurface.janitor_run).toEqual({ method: "POST", path: "/api/janitor/run", risk: "D" });
  expect(systemSurface.janitor_events).toEqual({ method: "GET", path: "/api/janitor/events", risk: "R" });
});
