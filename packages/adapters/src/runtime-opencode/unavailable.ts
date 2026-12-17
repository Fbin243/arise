import type { Host } from "../opencode-client.js";
import { OPENCODE_VERSION } from "./policy.js";

export const OPENCODE_UNAVAILABLE = `opencode runtime unavailable: managed OpenCode ${OPENCODE_VERSION} is missing`;

type Callable = (...args: unknown[]) => Promise<never>;

function isHost(value: object): value is Host {
  return typeof value === "object";
}

function idle(signal: AbortSignal | undefined): AsyncIterable<never> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<never>>((resolve) => {
          signal?.addEventListener("abort", () => resolve({ done: true, value: undefined }));
        }),
    }),
  };
}

function rejecting(reason: string): Callable {
  const call = (): Promise<never> => Promise.reject(new Error(reason));
  return new Proxy(call, { get: (_target, key) => (key === "then" ? undefined : rejecting(reason)) });
}

function subscriptions(): { subscribe: (options?: { signal?: AbortSignal }) => AsyncIterable<never> } {
  return { subscribe: (options) => idle(options?.signal) };
}

export function unavailableHost(reason: string): Host {
  const members = new Map<string | symbol, unknown>([
    ["event", subscriptions()],
    ["close", () => Promise.resolve()],
    ["configure", undefined],
    ["needsReload", undefined],
    ["apply", undefined],
    ["evictLocation", undefined],
    ["knownServers", undefined],
    ["then", undefined],
  ]);
  const host = new Proxy(
    {},
    {
      get: (_target, key) => (members.has(key) ? members.get(key) : rejecting(reason)),
    },
  );
  if (isHost(host)) return host;
  throw new Error(reason);
}
