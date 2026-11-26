import { spawnSync } from "node:child_process";

export type DockerRunner = (args: string[], environment: Record<string, string>) => string;

export interface LocalDocker {
  prefix: string[];
  environment: Record<string, string>;
}

export function dockerCommand(args: string[], environment: Record<string, string>): string {
  const result = spawnSync(args[0] ?? "", args.slice(1), {
    env: environment,
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer: 16 * 1024,
  });
  if (result.error !== undefined || result.status !== 0) throw new Error("Docker endpoint discovery or inspection failed");
  return result.stdout.trim();
}

function localEndpoint(endpoint: unknown): string {
  if (typeof endpoint !== "string" || endpoint.length > 4096) throw new Error("invalid Docker endpoint");
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("invalid Docker endpoint");
  }
  if (
    url.protocol !== "unix:" ||
    url.host !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    !endpoint.startsWith("unix:///") ||
    [...endpoint].some((character) => character.charCodeAt(0) <= 32)
  )
    throw new Error("only local Unix Docker sockets are supported; remote Docker endpoints are refused");
  return endpoint;
}

function contextEndpoint(context: string, environment: Record<string, string>, runner: DockerRunner): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,255}$/.test(context)) throw new Error("invalid Docker context name");
  const raw = runner(["docker", "context", "inspect", context, "--format", "{{json .Endpoints.docker.Host}}"], environment);
  if (raw.length > 16 * 1024) throw new Error("Docker context response exceeds limit");
  let endpoint: unknown;
  try {
    endpoint = JSON.parse(raw);
  } catch {
    throw new Error("invalid Docker context response");
  }
  return localEndpoint(endpoint);
}

export function resolveLocalDocker(environment: Record<string, string | undefined>, runner: DockerRunner = dockerCommand): LocalDocker {
  const clean = Object.fromEntries(
    Object.entries(environment).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"].includes(entry[0]),
    ),
  );
  const context = environment["DOCKER_CONTEXT"];
  const host = environment["DOCKER_HOST"];
  let endpoint: string;
  if (context) endpoint = contextEndpoint(context, clean, runner);
  else if (host) endpoint = localEndpoint(host);
  else endpoint = contextEndpoint(runner(["docker", "context", "show"], clean).trim(), clean, runner);
  return { prefix: ["docker", "--host", endpoint], environment: clean };
}
