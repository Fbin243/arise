import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess } from "@arise/sdk/process";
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

function fakeBinary(body: string): { dir: string; binary: string } {
  const dir = mkdtempSync(join(tmpdir(), "arise-fake-opencode-"));
  const binary = join(dir, "opencode");
  writeFileSync(binary, body, { mode: 0o755 });
  return { dir, binary };
}

test("fails to start when the binary is missing or exits immediately", async () => {
  const { dir, binary } = fakeBinary("#!/bin/sh\nexit 3\n");
  try {
    await expect(
      startOwnedServer({ root: join(dir, "a"), binary, env: { ...process.env, ARISE_HOME: dir }, warn: () => undefined }),
    ).rejects.toThrow("OpenCode version check exited unsuccessfully (3)");
    await expect(
      startOwnedServer({
        root: join(dir, "b"),
        binary: join(dir, "missing"),
        env: { ...process.env, ARISE_HOME: dir },
        warn: () => undefined,
      }),
    ).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

test("the executable-version deadline reaps TERM-resistant probe descendants", async () => {
  const { dir, binary } = fakeBinary('#!/bin/sh\ntrap "" TERM\nsh -c \'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60\' &\nwait\n');
  const marker = join(dir, "descendant");
  let pid = 0;
  try {
    await expect(
      startOwnedServer({
        root: join(dir, "runtime"),
        binary,
        env: { ...process.env, ARISE_HOME: dir, MARKER: marker },
        warn: () => undefined,
      }),
    ).rejects.toThrow("version check exited unsuccessfully");
    pid = Number(readFileSync(marker, "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    if (existsSync(marker)) pid = Number(readFileSync(marker, "utf8"));
    if (pid > 1 && probeProcess(pid).status === "alive") process.kill(pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
