import { z } from "zod";

export const AUTOMATION_OPERATIONS = [
  "request_submit",
  "agent_ask",
  "quest_approve",
  "quest_restart",
  "quest_resume",
  "quest_retry_step",
  "quest_skip_step",
  "quest_goto_step",
  "quest_form_reply",
  "quest_signal",
  "system_resume",
  "daemon_restart",
  "pipeline_run",
  "cron_run",
  "cron_enable",
  "watch_run",
  "watch_reset",
  "watch_add",
  "watch_resume",
  "script_test",
  "guardrail_test",
  "webhook_test",
  "registry_test",
  "integration_enable",
  "registry_enable",
  "skills_import",
  "config_init",
  "doctor_scan",
] as const;

export const ApprovalPolicySchema = z.strictObject({
  allow: z.array(z.enum(AUTOMATION_OPERATIONS)).default([]),
});

const aliases: Record<string, string> = {
  start: "request_submit",
  ask: "agent_ask",
  approve: "quest_approve",
  decide: "quest_approve",
  retry: "quest_restart",
  restart: "quest_restart",
  unpause: "quest_resume",
  resume: "system_resume",
  retryStep: "quest_retry_step",
  skipStep: "quest_skip_step",
  gotoStep: "quest_goto_step",
  runCron: "cron_run",
  setCronEnabled: "cron_enable",
  runWatch: "watch_run",
  resetWatch: "watch_reset",
  addWatch: "watch_add",
  testScript: "script_test",
  setIntegration: "integration_enable",
  initConfig: "config_init",
  addRepo: "repo_add",
  routeTest: "route_test",
  doctor: "doctor_get",
  dashboardUrl: "dashboard_login",
  inspectPack: "pack_inspect",
  inspectPackUpdate: "pack_update_review",
  inspectPackRestore: "pack_restore_review",
  outdatedPacks: "pack_outdated",
  searchPacks: "pack_search",
  registry_watchers_test: "registry_test",
  registry_triggers_test: "registry_test",
};

const routine = new Set([
  "repo_add",
  "script_validate",
  "route_test",
  "doctor_get",
  "dashboard_login",
  "pack_inspect",
  "pack_update_review",
  "pack_restore_review",
  "pack_outdated",
  "pack_search",
  "upgrade_check",
  "webhook_validate",
]);

export function approvalOperation(name: string): { operation: string; kind: "routine" | "eligible" | "mandatory" } {
  const operation = aliases[name] ?? name;
  if (routine.has(operation)) return { operation, kind: "routine" };
  if (AUTOMATION_OPERATIONS.some((item) => item === operation)) return { operation, kind: "eligible" };
  return { operation, kind: "mandatory" };
}
