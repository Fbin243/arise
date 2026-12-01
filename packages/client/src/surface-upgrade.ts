import { surfaceOperation as op } from "./surface-contract.js";

export const upgradeSurface = {
  daemon_version: op("GET", "/api/version", "R"),
  upgrade_check: op("GET", "/api/upgrade/check", "N"),
  upgrade_inspect: op("POST", "/api/upgrade/inspect", "N"),
  upgrade_apply: op("POST", "/api/upgrade/apply", "D"),
  upgrade_operation_get: op("GET", "/api/upgrade/operations/:id", "R"),
  upgrade_operation_cancel: op("POST", "/api/upgrade/operations/:id/cancel", "D"),
  upgrade_events_observe: op("GET", "/api/upgrade/operations/:id/events", "R"),
} as const;
