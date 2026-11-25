import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPENCODE_VERSION } from "./policy.js";
import { isolatedEnvironment, startOwnedServer } from "./server.js";

test("isolates global config, home and persistent state while leaving repository discovery enabled", () => {
  const root = "/isolated";
  const env = isolatedEnvironment(root, {
    PATH: "/bin",
    HOME: "/original",
    ANTHROPIC_API_KEY: "provider-value",
    OPENCODE_DB: "/user.db",
    OPENCODE_CONFIG: "/user.json",
    OPENCODE_CONFIG_CONTENT: '{"plugins":["foreign"]}',
    OPENCODE_DISABLE_PROJECT_CONFIG: "true",
    OPENCODE_DISABLE_CLAUDE_CODE: "true",
  });
  expect(env["HOME"]).toBe("/original");
  expect(env["ANTHROPIC_API_KEY"]).toBe("provider-value");
  expect(env["OPENCODE_CONFIG"]).toBeUndefined();
  expect(env["OPENCODE_CONFIG_CONTENT"]).toBeUndefined();
  for (const key of [
    "OPENCODE_DISABLE_PROJECT_CONFIG",
    "OPENCODE_CONFIG_PROJECT_DISABLE",
    "OPENCODE_DISABLE_CLAUDE_CODE",
    "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
  ]) {
    expect(env[key]).toBeUndefined();
  }
  expect(env["OPENCODE_PASSWORD"]).toBeUndefined();
  expect(env["OPENCODE_TEST_HOME"]).toBe(join(root, "home"));
  expect(env["OPENCODE_CONFIG_DIR"]).toBe(join(root, "config"));
  expect(env["OPENCODE_DB"]).toBe(join(root, "data", "opencode.db"));
  for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) {
    expect(env[key]?.startsWith(`${root}/`)).toBe(true);
  }
});

const fakeServer = `#!/usr/bin/env bun
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch: (request) =>
    request.headers.get("authorization") === null
      ? new Response(null, { status: 401 })
      : Response.json({ version: process.env.FAKE_VERSION ?? "2.3.0", pid: process.pid }),
});
`;

function fakeBinary(body: string): { dir: string; binary: string } {
  const dir = mkdtempSync(join(tmpdir(), "arise-fake-opencode-"));
  const binary = join(dir, "opencode");
  writeFileSync(binary, body);
  chmodSync(binary, 0o755);
  return { dir, binary };
}

async function pidOf(server: { url: string; headers: Record<string, string> }): Promise<number> {
  const info: unknown = await (await fetch(`${server.url}/api/info`, { headers: server.headers })).json();
  if (typeof info === "object" && info !== null && "pid" in info && typeof info.pid === "number") return info.pid;
  throw new Error("no pid");
}

test("starts a private authenticated server, restarts it after a crash and stops it on close", async () => {
  const { dir, binary } = fakeBinary(fakeServer);
  const warnings: string[] = [];
  const server = await startOwnedServer({
    root: join(dir, "runtime"),
    binary,
    env: process.env,
    warn: (message) => warnings.push(message),
  });
  try {
    expect((await fetch(`${server.url}/api/info`)).status).toBe(401);
    const pid = await pidOf(server);
    expect(warnings).toEqual([]);
    process.kill(pid, "SIGKILL");
    await Bun.sleep(50);
    await server.ensure();
    expect(await pidOf(server)).not.toBe(pid);
    expect(warnings).toEqual(["owned OpenCode server exited; restarting"]);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
  await expect(server.ensure()).rejects.toThrow("closed");
  await expect(fetch(`${server.url}/api/info`)).rejects.toThrow();
}, 30000);

test("warns once when the server version differs from the pinned version", async () => {
  const { dir, binary } = fakeBinary(fakeServer);
  const warnings: string[] = [];
  const server = await startOwnedServer({
    root: join(dir, "runtime"),
    binary,
    env: { ...process.env, FAKE_VERSION: "9.9.9" },
    warn: (message) => warnings.push(message),
  });
  try {
    await server.ensure();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`9.9.9 differs from supported ${OPENCODE_VERSION}`);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("fails to start when the binary is missing or exits immediately", async () => {
  const { dir, binary } = fakeBinary("#!/bin/sh\nexit 3\n");
  try {
    await expect(startOwnedServer({ root: join(dir, "a"), binary, env: process.env, warn: () => undefined })).rejects.toThrow("exited");
    await expect(
      startOwnedServer({ root: join(dir, "b"), binary: join(dir, "missing"), env: process.env, warn: () => undefined }),
    ).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
