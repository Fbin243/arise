import { OpenCode } from "@opencode/client";
import type { Host } from "./opencode-client.js";
import type { ClaudeWorkers } from "./claude-workers.js";

function sessionAt(path: string): string | undefined {
  return /^\/api\/(?:experimental\/)?session\/([^/]+)/.exec(path)?.[1];
}

async function createdSession(response: Response): Promise<string> {
  const value: unknown = await response.clone().json();
  if (
    typeof value !== "object" ||
    value === null ||
    !("data" in value) ||
    typeof value.data !== "object" ||
    value.data === null ||
    !("id" in value.data) ||
    typeof value.data.id !== "string"
  )
    throw new Error("Native account runtime returned an invalid session");
  return value.data.id;
}

function removedSession(url: URL, init: RequestInit | undefined): string | undefined {
  if (init?.method !== "DELETE") return undefined;
  return /^\/api\/session\/([^/]+)$/.exec(url.pathname)?.[1];
}

export function claudeRouting(
  base: Host,
  workers: ClaudeWorkers,
): {
  sessions: Host["sessions"];
  message: Host["message"];
  permission: Host["permission"];
  endpoint: NonNullable<Host["endpoint"]>;
} {
  const routedFetch: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      const session = sessionAt(url.pathname);
      const create = url.pathname === "/api/session" && init?.method === "POST";
      const target = session !== undefined || create ? await workers.target(session) : undefined;
      const endpoint = (target?.host ?? base).endpoint;
      if (endpoint === undefined) throw new Error("Native account runtime transport is unavailable");
      const response = await endpoint.request(`${endpoint.url}${url.pathname}${url.search}`, {
        ...init,
        headers: { ...Object.fromEntries(new Headers(init?.headers)), ...endpoint.headers },
      });
      if (create && target && response.ok) workers.accounts.pin(await createdSession(response), target.credential);
      const removed = removedSession(url, init);
      if (target !== undefined && removed !== undefined && response.ok) workers.accounts.forget(removed);
      return response;
    },
    { preconnect: fetch.preconnect },
  );
  const url = "http://arise-native.invalid";
  const client = OpenCode.make({ baseUrl: url, fetch: routedFetch });
  return {
    sessions: client.session,
    message: client.message,
    permission: client.permission,
    endpoint: { url, headers: {}, request: routedFetch },
  };
}
