const routine = new Set([
  "doctor",
  "routeTest",
  "dashboardUrl",
  "inspectPack",
  "inspectPackUpdate",
  "inspectPackRestore",
  "outdatedPacks",
  "searchPacks",
  "initConfig",
  "addRepo",
  "pack_inspect",
  "pack_update_review",
  "pack_restore_review",
  "route_test",
  "doctor_get",
  "doctor_scan",
]);

export const ownerOperations = [
  "start",
  "request_submit",
  "approve",
  "resume",
  "retry",
  "restart",
  "retryStep",
  "skipStep",
  "gotoStep",
  "unpause",
  "runCron",
  "runWatch",
  "resetWatch",
  "ask",
  "testScript",
  "daemon_restart",
  "pipeline_run",
  "watch_resume",
] as const;

export type OwnerOperation = (typeof ownerOperations)[number];
type ConfirmationClass = "routine" | "owner" | "sensitive";

export function confirmationClass(operation: string): ConfirmationClass {
  if (routine.has(operation)) return "routine";
  if (ownerOperations.some((name) => name === operation)) return "owner";
  return "sensitive";
}
