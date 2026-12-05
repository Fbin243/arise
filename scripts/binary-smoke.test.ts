import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";

const root = resolve(import.meta.dir, "..");

async function smokeWithFixture(source: string, args: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "arise-smoke-version-"));
  try {
    const binary = join(dir, "arise");
    writeFileSync(binary, `#!/bin/sh\n${source}\n`, { mode: 0o700 });
    const child = Bun.spawn([process.execPath, "scripts/binary-smoke.ts", "--no-build", `--binary=${binary}`, ...args], {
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

test("binary smoke measures the running daemon using the host memory metric", async () => {
  const result = await smokeWithFixture(
    `
if [ "$1" = version ]; then
  printf '%s\\n' 'arise ${version} (api 1, config 1)'
  exit
fi
exec "${process.execPath}" - <<'DAEMON'
await Bun.write(Bun.env.ARISE_HOME + "/state/api-token", "fixture-token");
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.ARISE_PORT),
  routes: {
    "/": () => new Response('<div id="root"></div>'),
    "/api/health": () => Response.json({ ok: true }),
    "/api/pipelines": () => Response.json(["code-quest"]),
    "/api/webhooks": () => Response.json(["github"]),
  },
});
DAEMON
`,
    ["--idle=0", "--startup-ms=20000"],
  );

  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  const metric = process.platform === "darwin" ? "physical footprint" : "rss";
  expect(result.stdout).toMatch(new RegExp(`${metric} [0-9]+\\.[0-9] MB after 0s idle`));
}, 45_000);
