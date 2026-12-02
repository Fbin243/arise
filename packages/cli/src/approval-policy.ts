import { unwrap } from "@arise/client";
import type { AriseApi } from "./api.js";

export const unattendedOperations = [
  "quest_start",
  "quest_approve",
  "quest_retry",
  "quest_restart",
  "quest_step_retry",
  "quest_step_skip",
  "quest_step_goto",
  "quest_unpause",
  "daemon_resume",
  "cron_run",
  "cron_enable",
  "watch_add",
  "watch_run",
  "watch_reset",
  "watch_remove",
  "watch_resume",
  "pipeline_run",
] as const;

const aliases: Record<string, string> = {
  start: "quest_start",
  request_submit: "quest_start",
  approve: "quest_approve",
  retry: "quest_retry",
  restart: "quest_restart",
  retryStep: "quest_step_retry",
  skipStep: "quest_step_skip",
  gotoStep: "quest_step_goto",
  unpause: "quest_unpause",
  resume: "daemon_resume",
  runCron: "cron_run",
  addWatch: "watch_add",
  runWatch: "watch_run",
  resetWatch: "watch_reset",
  removeWatch: "watch_remove",
  pack_inspect: "inspectPack",
  pack_update_review: "inspectPackUpdate",
  pack_restore_review: "inspectPackRestore",
  route_test: "routeTest",
  doctor_get: "doctor",
  doctor_scan: "doctor",
};

const routine = new Set([
  "addRepo",
  "testScript",
  "routeTest",
  "doctor",
  "initConfig",
  "dashboardUrl",
  "inspectPack",
  "inspectPackUpdate",
  "inspectPackRestore",
  "searchPacks",
  "outdatedPacks",
  "dialogueAnswer",
  "validateConfig",
  "registrySchema",
  "worktrees",
  "packs",
  "verifyPacks",
  "validatePack",
  "integrations",
  "cronJobs",
  "cronRuns",
  "watcherDefs",
  "watches",
  "watchRuns",
  "models",
  "providers",
  "oauthStatus",
  "health",
  "repos",
  "questIdentity",
  "quests",
  "quest",
  "activity",
  "answer",
  "feedback",
  "steer",
  "message",
  "reject",
  "stopQuest",
  "interrupt",
  "pause",
  "stopAll",
  "cron_disable",
  "integration_disable",
  "facts_edit",
  "worktree_inspect",
]);

function decisionOperation(choice: unknown): string {
  if (choice === "answer") return "answer";
  return choice === "approve" ? "quest_approve" : "decide";
}

export function signalOperation(signal: { kind: string; choice?: string }): string {
  if (signal.kind === "decide" && signal.choice === "approve") return "quest_approve";
  if (signal.kind === "resume") return "quest_unpause";
  return "quest_signal";
}

export function methodOperation(method: string, args: unknown[]): string {
  if (method === "decide") return decisionOperation(args[1]);
  if (method === "setCronEnabled") return args[1] === true ? "cron_enable" : "cron_disable";
  if (method === "setIntegration") return args[1] === true ? "integration_enable" : "integration_disable";
  if (method === "editFacts" && args[2] !== true) return "facts_edit";
  if (method === "switchWorktree" && args[2] !== true) return "worktree_inspect";
  return aliases[method] ?? method;
}

export function operationClass(operation: string): "routine" | "eligible" | "approval" {
  const name = aliases[operation] ?? operation;
  if (routine.has(name)) return "routine";
  if (unattendedOperations.some((item) => item === name)) return "eligible";
  return "approval";
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function policyAllows(value: unknown, operation: string): boolean {
  if (!object(value) || value["scope"] !== "user" || value["repo"] !== null || !object(value["value"])) return false;
  const cli = value["value"]["cli"];
  if (!object(cli) || Object.keys(cli).some((key) => key !== "unattendedOperations")) return false;
  const grants = cli["unattendedOperations"];
  return (
    Array.isArray(grants) &&
    grants.every((name) => typeof name === "string" && unattendedOperations.some((item) => item === name)) &&
    grants.includes(aliases[operation] ?? operation)
  );
}

export async function hasUnattendedGrant(client: AriseApi | undefined, operation: string): Promise<boolean> {
  if (client === undefined || operationClass(operation) !== "eligible") return false;
  try {
    return policyAllows(await unwrap(client.hc.api.config.$get({ query: { scope: "user" } })), operation);
  } catch {
    return false;
  }
}
