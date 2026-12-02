import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { OpenCode } from "@opencode/client";
import { runManagedCommand } from "@arise/sdk";
import { spawnManaged } from "@arise/sdk/managed-process";
import { OPENCODE_VERSION } from "./policy.js";
import { executableVersion } from "./server.js";

export async function fixtureBinary(inherited: NodeJS.ProcessEnv) {
  const binary = join(homedir(), ".local/share/arise/runtime/opencode");
  if (!existsSync(binary)) return { binary, available: false };
  const home = mkdtempSync(join(tmpdir(), "arise-opencode-probe-"));
  try {
    const check = await runManagedCommand([binary, "--version"], {
      env: { ...inherited, ARISE_HOME: home },
      timeoutMs: 10_000,
      reject: false,
    });
    return { binary, available: check.exitCode === 0 && executableVersion(check.stdout) === OPENCODE_VERSION };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export async function startFixtureService(binary: string, root: string, home: string, inherited: NodeJS.ProcessEnv) {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const port = probe.port;
  await probe.stop(true);
  if (port === undefined) throw new Error("no port");
  const password = crypto.randomUUID();
  const headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` };
  const env = {
    ...Object.fromEntries(Object.entries(inherited).filter(([key]) => !key.startsWith("OPENCODE"))),
    OPENCODE_PASSWORD: password,
    OPENCODE_DISABLE_AUTOUPDATE: "true",
    HOME: home,
    ARISE_HOME: join(home, ".arise"),
    OPENCODE_TEST_HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_STATE_HOME: join(home, ".local/state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    OPENCODE_DB: join(home, ".local/share/opencode/opencode.db"),
  };
  const child = await spawnManaged([binary, "serve", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    env,
    output: "ignore",
  });
  await child.stdin.end();
  const baseUrl = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const ready = await fetch(`${baseUrl}/api/info`, { headers }).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) {
      return {
        client: OpenCode.make({ baseUrl, headers }),
        async stop() {
          child.kill();
          await child.exited;
        },
      };
    }
    await Bun.sleep(100);
  }
  child.kill();
  await child.exited;
  throw new Error("user opencode service did not start");
}
