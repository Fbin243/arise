import { OpenCode as RemoteClient } from "@opencode/client";
import { Service } from "@opencode/client/service";
import { Agent, fetch as undiciFetch } from "undici";

const longPollAgent = new Agent({ headersTimeout: 0, bodyTimeout: 0, keepAliveTimeout: 30_000 });

const longPollFetch: typeof globalThis.fetch = (input, init) =>
  undiciFetch(input as Parameters<typeof undiciFetch>[0], {
    ...(init as Parameters<typeof undiciFetch>[1]),
    dispatcher: longPollAgent,
  }) as unknown as ReturnType<typeof globalThis.fetch>;

type Client = ReturnType<typeof RemoteClient.make>;
export type Host = Client & { sessions: Client["session"]; close: () => Promise<void> };

export async function connectService(): Promise<Host> {
  const endpoint = await Service.ensure();
  const client = RemoteClient.make({ baseUrl: endpoint.url, fetch: longPollFetch, headers: Service.headers(endpoint) });
  return {
    ...client,
    sessions: client.session,
    close: () => Promise.resolve(),
  };
}
