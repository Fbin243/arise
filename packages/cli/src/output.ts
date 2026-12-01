import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { ApiError } from "@arise/client";
import type { AriseApi } from "./api.js";
import { ApprovalPolicySchema, approvalOperation } from "@arise/client";

interface OutputState {
  json: boolean;
  data?: unknown;
  stream?: boolean;
  write: (line: string) => void;
}

const state = new AsyncLocalStorage<OutputState>();

export function jsonMode(): boolean {
  return state.getStore()?.json === true;
}

export function recordResult(data: unknown): void {
  const current = state.getStore();
  if (current !== undefined) current.data = data;
}

export function beginStreamOutput(): void {
  const current = state.getStore();
  if (current !== undefined) current.stream = true;
}

export function writeStreamFrame(data: unknown): void {
  beginStreamOutput();
  const line = JSON.stringify(data);
  if (line === undefined) throw new CliError("INVALID_STREAM_FRAME", "Stream frames must be JSON values");
  const writer = state.getStore()?.write ?? console.log;
  writer(line);
}

export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface LocalApprovalRequest {
  operation: string;
  target: unknown;
  requestHash: string;
  daemon?: string;
}

let localApproval: ((request: LocalApprovalRequest) => Promise<boolean>) | undefined;
let approvalTarget: string | undefined;
let approvalPolicy: (() => Promise<unknown>) | undefined;

export function registerLocalApproval(
  callback?: (request: LocalApprovalRequest) => Promise<boolean>,
  daemon?: string,
  policy?: () => Promise<unknown>,
): void {
  localApproval = callback;
  approvalTarget = daemon;
  approvalPolicy = policy;
}

function requestHash(operation: string, target: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify({ operation, target, ...(approvalTarget === undefined ? {} : { daemon: approvalTarget }) }))
    .digest("hex");
}

export async function requirePrivateConfirmation(name: string, target: unknown): Promise<void> {
  const classified = approvalOperation(name);
  if (classified.kind === "routine") return;
  const operation = classified.operation;
  if (classified.kind === "eligible" && approvalPolicy !== undefined) {
    try {
      const policy = ApprovalPolicySchema.parse(await approvalPolicy());
      if (policy.allow.some((item) => item === operation)) return;
    } catch {
      throw new CliError("CONFIRMATION_REQUIRED", "Approval policy is unavailable or invalid", { needsConfirm: true, operation });
    }
  }
  const hash = requestHash(operation, target);
  const approve = localApproval;
  if (
    jsonMode() ||
    approve === undefined ||
    !(await approve({ operation, target, requestHash: hash, ...(approvalTarget === undefined ? {} : { daemon: approvalTarget }) })) ||
    requestHash(operation, target) !== hash
  ) {
    throw new CliError("CONFIRMATION_REQUIRED", "Use a trusted interactive approval channel for this operation", {
      needsConfirm: true,
      operation,
      requestHash: hash,
    });
  }
}

function needsConfirmation(method: string, args: unknown[]): boolean {
  const always = new Set([
    "approve",
    "resume",
    "retry",
    "restart",
    "retryStep",
    "skipStep",
    "gotoStep",
    "unpause",
    "installPack",
    "removePack",
    "testPack",
    "publishPack",
    "runCron",
    "runWatch",
    "resetWatch",
    "removeWatch",
    "addWatch",
    "testScript",
    "routeTest",
    "ask",
    "startOauth",
    "completeOauth",
    "start",
    "connectKey",
    "dashboardUrl",
    "inspectPack",
    "inspectPackUpdate",
    "inspectPackRestore",
    "outdatedPacks",
    "searchPacks",
    "cancelPack",
    "packSettings",
    "initConfig",
    "addRepo",
    "doctor",
  ]);
  if (always.has(method)) return true;
  if (method === "decide") return args[1] !== "answer";
  if (method === "setIntegration" || method === "setCronEnabled") return args[1] === true;
  if (method === "editFacts") return args[2] === true;
  if (method === "switchWorktree") return args[2] === true;
  return false;
}

async function approveMethod(key: string | symbol, args: unknown[]): Promise<void> {
  if (typeof key !== "string" || !needsConfirmation(key, args)) return;
  const target = key === "connectKey" || key === "completeOauth" ? { provider: args[0] } : args;
  await requirePrivateConfirmation(key, target);
}

async function invokeMethod(run: () => Promise<unknown>, key: string | symbol): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    if (key === "connectKey" || key === "completeOauth") {
      throw new ApiError("Private credential operation failed", error instanceof ApiError ? error.status : 403);
    }
    throw error;
  }
}

export function outputClient(client: AriseApi): AriseApi {
  return new Proxy(client, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (key === "hc") return value;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        await approveMethod(key, args);
        const result = await invokeMethod(async () => Reflect.apply(value, target, args), key);
        if (
          jsonMode() &&
          key === "switchWorktree" &&
          typeof result === "object" &&
          result !== null &&
          "needsConfirm" in result &&
          result.needsConfirm === true
        ) {
          const reasons =
            "reasons" in result && Array.isArray(result.reasons)
              ? result.reasons.filter((reason): reason is string => typeof reason === "string")
              : [];
          throw new ApiError("Worktree switch requires confirmation", 409, [], { needsConfirm: true, reasons });
        }
        recordResult(result);
        return result;
      };
    },
  });
}

function errorResult(error: unknown): unknown {
  if (error instanceof ApiError) return error.toJSON();
  if (error instanceof CliError) return { error: { code: error.code, message: error.message, ...error.details } };
  return { error: { code: "CLI_ERROR", message: error instanceof Error ? error.message : "Command failed" } };
}

export async function runOutput(json: boolean, run: () => Promise<unknown>): Promise<void> {
  const log = console.log;
  const current: OutputState = { json, write: log };
  if (json) console.log = () => undefined;
  try {
    await state.run(current, run);
    if (json && current.stream !== true) log(JSON.stringify({ data: current.data ?? null }));
  } catch (error) {
    process.exitCode = 1;
    if (current.stream === true) console.error(JSON.stringify(errorResult(error)));
    else if (json) log(JSON.stringify(errorResult(error)));
    else console.error(error instanceof Error ? error.message : "Command failed");
  } finally {
    console.log = log;
  }
}
