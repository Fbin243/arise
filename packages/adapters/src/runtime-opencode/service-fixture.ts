import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { OpenCode } from "@opencode/client";
import { OPENCODE_VERSION } from "./policy.js";
import { executableVersion } from "./server.js";

export function fixtureBinary() {
  const binary = join(homedir(), ".local/share/arise/runtime/opencode");
  const check = existsSync(binary) ? Bun.spawnSync([binary, "--version"]) : undefined;
  return { binary, available: check?.exitCode === 0 && executableVersion(check.stdout.toString()) === OPENCODE_VERSION };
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
    OPENCODE_TEST_HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_STATE_HOME: join(home, ".local/state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    OPENCODE_DB: join(home, ".local/share/opencode/opencode.db"),
  };
  const child = Bun.spawn([binary, "serve", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    env,
    stdout: "ignore",
    stderr: "ignore",
  });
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
