import {
  createApiClient,
  createConnectionFetch,
  daemonEnvironment,
  readApiToken,
  resolveDaemonConnection,
  type ConnectionOptions,
} from "@arise/client";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

export async function serveMcp(options: ConnectionOptions = {}): Promise<void> {
  const connection = resolveDaemonConnection(options, daemonEnvironment());
  const api = createApiClient(connection.baseUrl, createConnectionFetch(connection, readApiToken));
  await createServer(api, { target: connection.origin }).connect(new StdioServerTransport());
}
