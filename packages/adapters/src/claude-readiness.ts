import { setTimeout } from "node:timers/promises";
import type { Host } from "./opencode-client.js";
import { ClaudeRuntimeError } from "./claude-diagnostics.js";

const PATH = "/api/integration/claude-agent";

export interface ClaudeReadinessOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function ready(value: unknown): boolean {
  if (!record(value) || !record(value["data"])) return false;
  const data = value["data"];
  return (
    data["id"] === "claude-agent" &&
    Array.isArray(data["methods"]) &&
    data["methods"].some((method: unknown) => record(method) && method["id"] === "claude-login" && method["type"] === "external")
  );
}

function missing(value: unknown): boolean {
  return record(value) && value["_tag"] === "IntegrationNotFoundError" && value["integrationID"] === "claude-agent";
}

async function sdkLookup(host: Host, signal: AbortSignal): Promise<boolean> {
  try {
    return ready(await host.integration.get({ integrationID: "claude-agent" }, { signal }));
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

async function lookup(host: Host, signal: AbortSignal): Promise<boolean> {
  if (host.endpoint === undefined) return sdkLookup(host, signal);
  const response = await host.endpoint.request(`${host.endpoint.url}${PATH}`, { headers: host.endpoint.headers, signal });
  if (response.status === 404) {
    const body: unknown = await response.json();
    if (missing(body)) return false;
  } else if (response.ok) {
    return ready(await response.json());
  } else {
    await response.body?.cancel();
  }
  throw new ClaudeRuntimeError(PATH, { status: response.status });
}

export async function waitForClaude(host: Host, options: ClaudeReadinessOptions = {}): Promise<void> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
  const signal = options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]);
  for (;;) {
    signal.throwIfAborted();
    if (await lookup(host, signal)) return;
    await setTimeout(options.intervalMs ?? 100, undefined, { signal });
  }
}
