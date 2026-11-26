import { expect, test } from "bun:test";
import { dockerCommand, type DockerRunner, resolveLocalDocker } from "./local-linux-docker.ts";

test("explicit Unix host needs no context discovery and strips mutable endpoint environment", () => {
  const docker = resolveLocalDocker(
    {
      DOCKER_HOST: "unix:///local/docker.sock",
      DOCKER_TLS_VERIFY: "1",
      DOCKER_CERT_PATH: "/private/certs",
      PATH: "/bin",
    },
    () => {
      throw new Error("unexpected discovery");
    },
  );
  expect(docker.prefix).toEqual(["docker", "--host", "unix:///local/docker.sock"]);
  expect(docker.environment).toEqual({ PATH: "/bin" });
});

test("DOCKER_CONTEXT overrides DOCKER_HOST and is resolved once to a pinned Unix endpoint", () => {
  const calls: string[][] = [];
  const docker = resolveLocalDocker(
    {
      DOCKER_CONTEXT: "orbstack",
      DOCKER_HOST: "ssh://remote.test",
      HOME: "/private/home",
    },
    (args, environment) => {
      calls.push(args);
      expect(environment).toEqual({ HOME: "/private/home" });
      return JSON.stringify("unix:///local/orbstack.sock");
    },
  );
  expect(calls).toEqual([["docker", "context", "inspect", "orbstack", "--format", "{{json .Endpoints.docker.Host}}"]]);
  expect(docker.prefix).toEqual(["docker", "--host", "unix:///local/orbstack.sock"]);
});

test("without overrides the active context is inspected and the endpoint is frozen", () => {
  const calls: string[][] = [];
  const runner: DockerRunner = (args) => {
    calls.push(args);
    return args.at(-1) === "show" ? "desktop-linux\n" : JSON.stringify("unix:///local/desktop.sock");
  };
  expect(resolveLocalDocker({}, runner).prefix).toEqual(["docker", "--host", "unix:///local/desktop.sock"]);
  expect(calls).toEqual([
    ["docker", "context", "show"],
    ["docker", "context", "inspect", "desktop-linux", "--format", "{{json .Endpoints.docker.Host}}"],
  ]);
});

test("remote transports and credential URLs are rejected without disclosing their values", () => {
  for (const host of [
    "tcp://user:secret@remote.test:2376",
    "ssh://user:secret@remote.test",
    "http://remote.test",
    "npipe:////./pipe/docker_engine",
  ]) {
    expect(() => resolveLocalDocker({ DOCKER_HOST: host })).toThrow("only local Unix Docker sockets");
    try {
      resolveLocalDocker({ DOCKER_HOST: host });
    } catch (error) {
      expect(String(error)).not.toContain("secret");
      expect(String(error)).not.toContain("remote.test");
    }
  }
});

test("context responses are bounded, narrowed and never included in diagnostics", () => {
  for (const raw of ["not-json-secret", "null", "{}", "42", JSON.stringify("ssh://user:secret@remote.test"), "x".repeat(16_385)]) {
    expect(() => resolveLocalDocker({ DOCKER_CONTEXT: "local" }, () => raw)).toThrow();
  }
  expect(() => resolveLocalDocker({ DOCKER_CONTEXT: "--bad" }, () => "")).toThrow("invalid Docker context name");
  expect(() => resolveLocalDocker({ DOCKER_HOST: "not-a-url-secret" })).toThrow("invalid Docker endpoint");
});

test("discovery runner bounds output and suppresses subprocess diagnostics", () => {
  expect(dockerCommand([process.execPath, "-e", 'process.stdout.write("unix:///local/socket")'], {})).toBe("unix:///local/socket");
  expect(() => dockerCommand([process.execPath, "-e", 'process.stderr.write("secret"); process.exit(1)'], {})).toThrow(
    "Docker endpoint discovery or inspection failed",
  );
  expect(() => dockerCommand([process.execPath, "-e", 'process.stdout.write("secret".repeat(5000))'], {})).toThrow(
    "Docker endpoint discovery or inspection failed",
  );
});
