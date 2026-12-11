import type { Fetcher } from "./api.js";
import type { SecretVault } from "@arise/sdk/local-secret";
import { createConnectionFetch, requestOrigin, resolveDaemonConnection, type DaemonEnvironment } from "./connection.js";

export function daemonEnvironment(): DaemonEnvironment {
  return { apiUrl: process.env["ARISE_API_URL"], port: process.env["ARISE_PORT"] };
}

export async function readApiToken(vault?: SecretVault | null): Promise<string> {
  const override = process.env["ARISE_API_TOKEN"];
  if (override !== undefined && override !== "") return override;
  const { cachedLocalSecret } = await import("@arise/sdk/local-secret");
  const { homedir } = await import("node:os");
  const { join } = await import("node:path");
  return await cachedLocalSecret({ home: process.env["ARISE_HOME"] ?? join(homedir(), ".arise"), name: "api-token" }, vault);
}

export const authenticatedFetch: Fetcher = async (input, init) => {
  if (!("window" in globalThis)) {
    const connection = resolveDaemonConnection({ baseUrl: requestOrigin(input) });
    return createConnectionFetch(connection, readApiToken)(input, init);
  }
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
  return await fetch(input, { ...init, headers });
};
