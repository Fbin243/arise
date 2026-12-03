import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectService } from "./opencode-client.js";
import { OPENCODE_VERSION } from "./runtime-opencode/policy.js";

function installFixture(home: string): void {
  const directory = join(home, ".local/share/arise/runtime");
  mkdirSync(directory, { recursive: true });
  const binary = join(directory, "opencode");
  const bun = process.execPath.replaceAll("'", "'\\''");
  writeFileSync(
    binary,
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  printf '%s\\n' '${OPENCODE_VERSION}'
  exit 0
fi
exec '${bun}' "$0.ts" "$@"
`,
    { mode: 0o700 },
  );
  writeFileSync(
    `${binary}.ts`,
    `
await Bun.write("dcp-at-launch.json", await Bun.file(process.env.OPENCODE_CONFIG_DIR + "/dcp.json").text());
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.argv[process.argv.indexOf("--port") + 1]),
  fetch: (request) => {
    if (new URL(request.url).pathname === "/api/info") return Response.json({ version: "${OPENCODE_VERSION}" });
    if (request.method === "POST") return new Response(null, { status: 204 });
    return Response.json({ data: [], cursor: {} });
  },
});
`,
  );
}

test("managed account workers see the same daemon context limits at launch", async () => {
  const home = mkdtempSync(join(tmpdir(), "arise-worker-context-"));
  const runtime = join(home, "runtime");
  try {
    installFixture(home);
    const host = await connectService({
      root: runtime,
      env: { HOME: home },
      lookup: () => undefined,
      warn: () => undefined,
      contextLimits: { default: { min: "25%", max: "80%" }, byModel: { "test/model": { min: 35000, max: 45000 } } },
    });
    try {
      const accounts = host.nativeAccounts;
      if (accounts === undefined || host.withProvider === undefined) throw new Error("Managed account routing unavailable");
      const account = join(accounts.root, crypto.randomUUID());
      accounts.bind("test-account", join(account, "claude"));
      await host.withProvider("claude-agent", "test-account", async () => {
        const main = readFileSync(join(runtime, "dcp-at-launch.json"), "utf8");
        const worker = readFileSync(join(account, "runtime", "dcp-at-launch.json"), "utf8");
        expect(worker).toBe(main);
        expect(JSON.parse(worker).compress).toMatchObject({
          minContextLimit: "25%",
          maxContextLimit: "80%",
          modelMinLimits: { "test/model": 35000 },
          modelMaxLimits: { "test/model": 45000 },
        });
      });
    } finally {
      await host.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);
