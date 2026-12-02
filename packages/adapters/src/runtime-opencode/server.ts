import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnManaged, type ManagedProcess } from "@arise/sdk/managed-process";
import { OPENCODE_VERSION } from "./policy.js";

const VERSION_TIMEOUT_MS = 15_000;

export function executableVersion(output: string): string {
  return output.trim().replace(/^opencode v(?=\d+\.\d+\.\d+$)/, "");
}

export function isolatedEnvironment(root: string, inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(inherited)) {
    if (!/^OPENCODE(_|$)/.test(key)) kept[key] = value;
  }
  return {
    ...kept,
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: join(root, "cache"),
    OPENCODE_TEST_HOME: join(root, "home"),
    OPENCODE_CONFIG_DIR: join(root, "config"),
    OPENCODE_DB: join(root, "data", "opencode.db"),
    OPENCODE_DISABLE_AUTOUPDATE: "true",
  };
}

export class OpenCodeMissingError extends Error {
  constructor(binary: string) {
    super(`OpenCode ${OPENCODE_VERSION} is required at ${binary}; install the arise agent runtime`);
  }
}

export interface ServerOptions {
  root: string;
  env: NodeJS.ProcessEnv;
  binary?: string;
  warn: (message: string) => void;
}

export class OwnedServer {
  readonly headers: Record<string, string>;
  private child: ManagedProcess | undefined;
  private starting: Promise<void> | undefined;
  private stopped = false;
  private monitor: ReturnType<typeof setInterval> | undefined;
  readonly url: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly binary: string;

  constructor(
    private readonly options: ServerOptions,
    port: number,
  ) {
    this.binary = options.binary ?? join(options.env["HOME"] ?? homedir(), ".local/share/arise/runtime/opencode");
    const password = crypto.randomUUID();
    this.headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` };
    this.url = `http://127.0.0.1:${port}`;
    this.env = {
      ...isolatedEnvironment(options.root, options.env),
      OPENCODE_PASSWORD: password,
      OPENCODE_SERVER_PASSWORD: password,
    };
    for (const directory of ["home", "config", "data", "state", "cache", "xdg-config"]) {
      mkdirSync(join(options.root, directory), { recursive: true, mode: 0o700 });
    }
  }

  async start(): Promise<void> {
    await this.ensure();
    this.monitor = setInterval(() => {
      void this.ensure().catch((error: unknown) => this.options.warn(`OpenCode health/restart failed: ${String(error)}`));
    }, 1000);
    this.monitor.unref();
  }

  ensure(): Promise<void> {
    if (this.stopped) return Promise.reject(new Error("OpenCode runtime is closed"));
    if (this.starting !== undefined) return this.starting;
    this.starting = this.healthy().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private exited(child: ManagedProcess): boolean {
    return child.exitCode !== null;
  }

  private async launch(): Promise<ManagedProcess> {
    if (this.child !== undefined && !this.exited(this.child)) return this.child;
    if (this.child !== undefined) this.options.warn("owned OpenCode server exited; restarting");
    const check = await spawnManaged([this.binary, "--version"], {
      cwd: this.options.root,
      env: this.env,
    });
    await check.stdin.end();
    const timer = setTimeout(() => check.kill(), VERSION_TIMEOUT_MS);
    let version: string;
    try {
      const [output, code] = await Promise.all([
        new Response(check.stdout).text(),
        check.exited,
        check.stderr.pipeTo(new WritableStream()),
      ]);
      if (code !== 0) throw new Error(`OpenCode version check exited unsuccessfully (${code})`);
      version = executableVersion(output);
    } finally {
      clearTimeout(timer);
    }
    if (version !== OPENCODE_VERSION) throw new OpenCodeVersionError(version);
    this.child = await spawnManaged([this.binary, "serve", "--hostname", "127.0.0.1", "--port", new URL(this.url).port], {
      cwd: this.options.root,
      env: this.env,
      output: "ignore",
    });
    await this.child.stdin.end();
    return this.child;
  }

  private async probe(): Promise<number> {
    const response = await fetch(`${this.url}/api/info`, { headers: this.headers, signal: AbortSignal.timeout(1000) });
    if (!response.ok) return response.status;
    const info: unknown = await response.json();
    if (typeof info !== "object" || info === null || !("version" in info) || typeof info.version !== "string") {
      throw new Error("invalid OpenCode server info");
    }
    if (info.version !== OPENCODE_VERSION) throw new OpenCodeVersionError(info.version);
    return response.status;
  }

  private async healthy(): Promise<void> {
    const child = await this.launch();
    let status = 0;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      try {
        status = await this.probe();
        if (status >= 200 && status < 300) return;
      } catch (error) {
        if (error instanceof OpenCodeVersionError) {
          child.kill();
          await child.exited;
          throw error;
        }
        if (this.exited(child)) throw new Error(`owned OpenCode server exited (${child.exitCode})`);
      }
      await Bun.sleep(100);
    }
    child.kill();
    await child.exited;
    throw new Error(`owned OpenCode server failed its health check (${status})`);
  }

  async close(): Promise<void> {
    this.stopped = true;
    clearInterval(this.monitor);
    try {
      await this.starting;
    } catch (error) {
      this.options.warn(`OpenCode startup was interrupted: ${String(error)}`);
    }
    this.child?.kill();
    await this.child?.exited;
  }
}

export async function startOwnedServer(options: ServerOptions): Promise<OwnedServer> {
  const binary = options.binary ?? join(options.env["HOME"] ?? homedir(), ".local/share/arise/runtime/opencode");
  if (Bun.which(binary, { PATH: options.env["PATH"] ?? Bun.env["PATH"] ?? "" }) === null) throw new OpenCodeMissingError(binary);
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const port = reservation.port;
  await reservation.stop(true);
  if (port === undefined) throw new Error("cannot allocate OpenCode port");
  const server = new OwnedServer({ ...options, binary }, port);
  try {
    await server.start();
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}

class OpenCodeVersionError extends Error {
  constructor(actual: string) {
    super(`OpenCode ${actual} differs from required ${OPENCODE_VERSION}; reinstall the arise agent runtime`);
  }
}
