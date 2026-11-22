import type { AgentRuntime, RuntimePort } from "@arise/sdk/ports";
import type { Store } from "../store/index.js";
import type { RuntimeRegistry } from "./registry.js";

export interface RuntimeScope {
  store: Pick<Store, "agentSessions">;
  registry: RuntimeRegistry;
  fallback: RuntimePort;
}

export interface RuntimeProbe {
  runtime: string;
  ok: boolean;
  detail: string;
}

function method(runtime: AgentRuntime, name: "activityAt" | "ping" | "send"): ((...args: unknown[]) => unknown) | undefined {
  const fn: unknown = Reflect.get(runtime, name);
  if (typeof fn !== "function") return undefined;
  return (...args) => Reflect.apply(fn, runtime, args);
}

export function runtimeScope(d: { store: Store; runtimeRegistry: RuntimeRegistry; ports: { runtime: RuntimePort } }): RuntimeScope {
  return { store: d.store, registry: d.runtimeRegistry, fallback: d.ports.runtime };
}

export function runtimeOf(scope: RuntimeScope, sessionId: string): AgentRuntime | undefined {
  const id = scope.store.agentSessions.runtimeOf(sessionId);
  return id === undefined ? undefined : scope.registry.get(id);
}

export function abortSession(scope: RuntimeScope, sessionId: string): Promise<void> {
  const owner = runtimeOf(scope, sessionId);
  if (owner === undefined) return scope.fallback.abort(sessionId);
  return owner.abort(sessionId);
}

export async function sendToSession(scope: RuntimeScope, sessionId: string, text: string): Promise<void> {
  const owner = runtimeOf(scope, sessionId);
  const send = owner === undefined ? scope.fallback.send?.bind(scope.fallback) : method(owner, "send");
  if (send === undefined) throw new Error("the runtime cannot send to sessions");
  await send(sessionId, text);
}

export function sessionActivityAt(scope: RuntimeScope, sessionId: string): number | undefined {
  const owner = runtimeOf(scope, sessionId);
  if (owner === undefined) return scope.fallback.activityAt?.(sessionId);
  const at = method(owner, "activityAt")?.(sessionId);
  return typeof at === "number" ? at : undefined;
}

async function probe(runtime: string, ping: () => unknown): Promise<RuntimeProbe> {
  try {
    await ping();
    return { runtime, ok: true, detail: "reachable" };
  } catch (e) {
    return { runtime, ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

export async function probeRuntimes(scope: RuntimeScope): Promise<RuntimeProbe[]> {
  const probes = scope.registry.list().flatMap((runtime) => {
    const ping = method(runtime, "ping");
    return ping === undefined ? [] : [{ id: runtime.id, ping }];
  });
  const legacy = scope.fallback.ping;
  if (probes.length === 0 && legacy !== undefined) return [await probe("default", () => legacy.call(scope.fallback))];
  return Promise.all(probes.map((p) => probe(p.id, () => p.ping())));
}
