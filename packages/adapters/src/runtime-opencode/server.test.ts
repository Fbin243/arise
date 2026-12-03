import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OPENCODE_VERSION } from "./policy.js";
import { executableVersion, isolatedEnvironment, startOwnedServer } from "./server.js";

test("normalizes only a bare version or the exact official executable label", () => {
  for (const output of [OPENCODE_VERSION, `opencode v${OPENCODE_VERSION}\n`]) {
    expect(executableVersion(output)).toBe(OPENCODE_VERSION);
  }
  for (const output of [`opencode v${OPENCODE_VERSION}\nbad`, `other v${OPENCODE_VERSION}`, `opencode v${OPENCODE_VERSION}-beta`]) {
    expect(executableVersion(output)).not.toBe(OPENCODE_VERSION);
  }
});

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

const fakeServer = `if (process.env.FAKE_PID) await Bun.write(process.env.FAKE_PID, String(process.pid));
const version = process.env.FAKE_VERSION_FILE
  ? (await Bun.file(process.env.FAKE_VERSION_FILE).text()).trim()
  : process.env.FAKE_VERSION ?? "${OPENCODE_VERSION}";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch: (request) =>
    request.headers.get("authorization") === null
      ? new Response(null, { status: 401 })
      : Response.json({ version, pid: process.pid }),
});
`;

test("accepts the official executable version label while requiring the exact authenticated API version", async () => {
  const { dir, binary } = fakeBinary();
  const env = { ...process.env, PATH: "", FAKE_BINARY_VERSION: `opencode v${OPENCODE_VERSION}\n` };
  try {
    const server = await startOwnedServer({ root: join(dir, "runtime"), binary, env, warn: () => undefined });
    try {
      expect(await pidOf(server)).toBeGreaterThan(0);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

function writeFakeServer(binary: string): void {
  const bun = process.execPath.replaceAll("'", "'\\''");
  writeFileSync(`${binary}.ts`, fakeServer);
  writeFileSync(
    binary,
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  printf '%s\\n' "\${FAKE_BINARY_VERSION-${OPENCODE_VERSION}}"
  exit 0
fi
exec '${bun}' "$0.ts" "$@"
`,
    { mode: 0o755 },
  );
}

function fakeBinary(body?: string): { dir: string; binary: string } {
  const dir = mkdtempSync(join(tmpdir(), "arise-fake-opencode-"));
  const binary = join(dir, "opencode");
  if (body === undefined) writeFakeServer(binary);
  else writeFileSync(binary, body, { mode: 0o755 });
  return { dir, binary };
}

async function pidOf(server: { url: string; headers: Record<string, string> }): Promise<number> {
  const info: unknown = await (await fetch(`${server.url}/api/info`, { headers: server.headers })).json();
  if (typeof info === "object" && info !== null && "pid" in info && typeof info.pid === "number") return info.pid;
  throw new Error("no pid");
}

test("starts a private authenticated server, restarts it after a crash and stops it on close", async () => {
  const { dir, binary } = fakeBinary();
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

test("rejects a mismatched server version and terminates the child", async () => {
  const { dir, binary } = fakeBinary();
  const pidFile = join(dir, "pid");
  try {
    await expect(
      startOwnedServer({
        root: join(dir, "runtime"),
        binary,
        env: { ...process.env, FAKE_VERSION: "9.9.9", FAKE_PID: pidFile },
        warn: () => undefined,
      }),
    ).rejects.toThrow(`9.9.9 differs from required ${OPENCODE_VERSION}`);
    expect(() => process.kill(Number(readFileSync(pidFile, "utf8")), 0)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("uses the shared managed binary rather than a conflicting personal PATH binary", async () => {
  const { dir, binary } = fakeBinary("#!/bin/sh\nexit 99\n");
  await expect(
    startOwnedServer({
      root: join(dir, "missing-runtime"),
      env: { ...process.env, HOME: dir, PATH: `${dir}:${process.env["PATH"]}` },
      warn: () => undefined,
    }),
  ).rejects.toThrow("install the arise agent runtime");
  const managed = join(dir, ".local/share/arise/runtime");
  mkdirSync(managed, { recursive: true });
  writeFakeServer(join(managed, "opencode"));
  const server = await startOwnedServer({
    root: join(dir, "runtime"),
    env: { ...process.env, HOME: dir, PATH: `${join(binary, "..")}:${process.env["PATH"]}` },
    warn: () => undefined,
  });
  try {
    expect(await pidOf(server)).toBeGreaterThan(0);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refuses a mismatched executable before serving and rechecks every restart", async () => {
  const { dir, binary } = fakeBinary();
  try {
    await expect(
      startOwnedServer({
        root: join(dir, "runtime"),
        binary,
        env: { ...process.env, FAKE_BINARY_VERSION: "9.9.9" },
        warn: () => undefined,
      }),
    ).rejects.toThrow("differs from required");
    const server = await startOwnedServer({ root: join(dir, "runtime"), binary, env: process.env, warn: () => undefined });
    try {
      process.kill(await pidOf(server), "SIGKILL");
      await Bun.sleep(50);
      writeFileSync(binary, "#!/bin/sh\necho '9.9.9'\n");
      await expect(server.ensure()).rejects.toThrow("differs from required");
    } finally {
      await server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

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

test("requires a matching server API version again after a crash and kills an incompatible restart", async () => {
  const { dir, binary } = fakeBinary();
  const versionFile = join(dir, "version");
  const pidFile = join(dir, "pid");
  writeFileSync(versionFile, OPENCODE_VERSION);
  const server = await startOwnedServer({
    root: join(dir, "runtime"),
    binary,
    env: { ...process.env, FAKE_VERSION_FILE: versionFile, FAKE_PID: pidFile },
    warn: () => undefined,
  });
  try {
    process.kill(await pidOf(server), "SIGKILL");
    await Bun.sleep(50);
    writeFileSync(versionFile, "9.9.9");
    await expect(server.ensure()).rejects.toThrow("differs from required");
    expect(() => process.kill(Number(readFileSync(pidFile, "utf8")), 0)).toThrow();
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
