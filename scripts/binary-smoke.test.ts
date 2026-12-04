import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";

const root = resolve(import.meta.dir, "..");

async function smokeWithFixture(source: string) {
  const dir = mkdtempSync(join(tmpdir(), "arise-smoke-version-"));
  try {
    const binary = join(dir, "arise");
    writeFileSync(binary, `#!/bin/sh\n${source}\n`, { mode: 0o700 });
    const child = Bun.spawn([process.execPath, "scripts/binary-smoke.ts", "--no-build", `--binary=${binary}`], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 40_000,
    });
    const [exitCode, stdout, stderr] = await Promise.all([child.exited, child.stdout.text(), child.stderr.text()]);
    return { exitCode, stdout, stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("binary smoke accepts a valid version after the old cold-launch deadline", async () => {
  const line = `arise ${version} (api 1, config 1)`;
  const result = await smokeWithFixture(`
if [ "$1" != version ]; then exit 42; fi
/bin/sleep 11
printf '%s\\n' '${line}'
`);
  expect(result.stdout).toContain(line);
}, 45_000);

test("binary smoke reports unexpected version output and still rejects it", async () => {
  const result = await smokeWithFixture("printf '%s\\n' 'arise wrong-version'");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr).toContain("arise version failed");
  expect(result.stderr).toContain("stdout: arise wrong-version");
});

const fixtureDaemon = `
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const home = Bun.env.ARISE_HOME;
if (process.argv[2] === "version") {
  console.log(${JSON.stringify(`arise ${version} (api 1, config 1)`)});
  process.exit(0);
}
const mark = (phase) => {
  const path = Bun.env.ARISE_STARTUP_PROFILE;
  if (path) appendFileSync(path, JSON.stringify({ phase, ns: process.hrtime.bigint().toString(), cpuUs: process.cpuUsage() }) + "\\n");
};
mark("compiled-entry");
mkdirSync(join(home, "state"), { recursive: true });
writeFileSync(join(home, "state", "api-token"), "fixture-token");
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.ARISE_PORT),
  fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/health") {
      mark("health-response");
      return Response.json({ ok: true });
    }
    if (pathname === "/") return new Response('<div id="root"></div>');
    if (req.headers.get("authorization") !== "Bearer fixture-token") return new Response(null, { status: 401 });
    return Response.json(pathname === "/api/pipelines" ? "code-quest" : "github");
  },
});
`;

async function profiledFixture(source: string, flags: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "arise-smoke-profile-"));
  try {
    const path = join(dir, "bin");
    const profiles = join(dir, "timings");
    writeFileSync(path, `#!${process.execPath}\n${source}`, { mode: 0o700 });
    const result = Bun.spawn(
      [
        process.execPath,
        "scripts/binary-smoke.ts",
        "--no-build",
        `--binary=${path}`,
        `--startup-profile=${profiles}`,
        "--idle=0",
        ...flags,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 15_000 },
    );
    const [code, out, err] = await Promise.all([result.exited, result.stdout.text(), result.stderr.text()]);
    const fresh = readFileSync(join(profiles, "fresh-parent.json"), "utf8");
    const warm = existsSync(join(profiles, "warm-parent.json"));
    const traced = existsSync(join(profiles, "fresh-child.jsonl"));
    return { code, out, err, fresh, warm, traced };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("diagnostic captures a comparable child phase and first successful parent probe without forgiving an over-budget launch", async () => {
  const result = await profiledFixture(fixtureDaemon, ["--profile-daemon-first", "--startup-ms=0.001"]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("exceeds the budget");
  expect(result.warm).toBe(true);
  expect(result.traced).toBe(true);
  const { startupMs, phases } = JSON.parse(result.fresh) as {
    startupMs: number;
    phases: { phase: string; sinceLaunchMs: number }[];
  };
  expect(phases.map(({ phase }) => phase)).toEqual(["compiled-entry", "health-response"]);
  expect(phases[0]?.sinceLaunchMs).toBeGreaterThan(0);
  expect(phases[1]?.sinceLaunchMs).toBeLessThanOrEqual(startupMs + 1);
  expect(result.fresh).toContain('"outcome": 200');
  expect(result.fresh).toContain('"precedingVersionMs": null');
});

test("control leaves the child uninstrumented and runs mandatory authenticated assertions", async () => {
  const source = fixtureDaemon.replace('"code-quest"', '"missing-pipeline"');
  const result = await profiledFixture(source, ["--profile-control"]);
  expect(result.code).toBe(1);
  expect(result.err).toContain("registry has no code-quest pipeline");
  expect(result.traced).toBe(false);
  expect(result.warm).toBe(false);
  expect(result.fresh).toContain('"outcome": 200');
  expect(result.fresh).not.toContain("fixture-token");
});

test("an unhealthy diagnostic fails without leaking the daemon log", async () => {
  const source = fixtureDaemon.replace('mark("compiled-entry");', 'console.error("one-time-login-fixture"); process.exit(42);');
  const result = await profiledFixture(source, []);
  expect(result.code).toBe(1);
  expect(result.err).toContain("daemon exited with 42");
  expect(result.err + result.fresh).not.toContain("one-time-login-fixture");
  expect(result.fresh).toContain('"startupMs": null');
  expect(result.warm).toBe(false);
});
