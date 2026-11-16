import { OpenCode as RemoteClient } from "@opencode/client";
import { Service } from "@opencode/client/service";

type Client = ReturnType<typeof RemoteClient.make>;
export type Host = Client & { sessions: Client["session"]; close: () => Promise<void> };

export async function connectService(): Promise<Host> {
  const endpoint = await Service.ensure();
  const client = RemoteClient.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
  return {
    ...client,
    sessions: client.session,
    close: () => Promise.resolve(),
  };
}
