import type { Fetcher } from "./api.js";

export interface DaemonEnvironment {
  apiUrl?: string | undefined;
  port?: string | undefined;
}

export interface ConnectionOptions {
  baseUrl?: string;
  trustRemote?: boolean;
}

export interface DaemonConnection {
  baseUrl: string;
  origin: string;
}

export function requestOrigin(input: Request | string | URL): string {
  let url: URL;
  try {
    url = new URL(input instanceof Request ? input.url : String(input));
  } catch {
    throw new Error("Invalid daemon request URL");
  }
  if (url.username !== "" || url.password !== "") throw new Error("Daemon request URL must not contain credentials");
  return url.origin;
}

function isLoopback(url: URL): boolean {
  return url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
}

function daemonUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid daemon URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Daemon URL must use HTTP or HTTPS");
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "" || url.pathname !== "/") {
    throw new Error("Daemon URL must be an origin without credentials, path, query or fragment");
  }
  return url;
}

function loopbackUrl(port: string | undefined): string {
  const value = port ?? "7777";
  if (!/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new Error("Invalid daemon port");
  return `http://127.0.0.1:${value}`;
}

export function resolveDaemonConnection(options: ConnectionOptions = {}, environment: DaemonEnvironment = {}): DaemonConnection {
  const url = daemonUrl(options.baseUrl ?? environment.apiUrl ?? loopbackUrl(environment.port));
  if (!isLoopback(url) && options.trustRemote !== true) throw new Error("Remote daemon requires explicit trusted configuration");
  if (!isLoopback(url) && url.protocol !== "https:") throw new Error("Remote daemon requires HTTPS");
  return { baseUrl: url.origin, origin: url.origin };
}

export function createConnectionFetch(connection: DaemonConnection, token: () => Promise<string>, fetcher: Fetcher = fetch): Fetcher {
  return async (input, init) => {
    if (requestOrigin(input) !== connection.origin) throw new Error("Refusing credentials for a different daemon origin");
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    if (!headers.has("authorization")) headers.set("authorization", `Bearer ${await token()}`);
    return fetcher(input, { ...init, headers, redirect: "error" });
  };
}
