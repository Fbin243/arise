import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { OPENCODE_VERSION } from "./policy.js";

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
    super(`${binary} not found on PATH`);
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
  private child: ReturnType<typeof Bun.spawn> | undefined;
  private starting: Promise<void> | undefined;
  private stopped = false;
  private monitor: ReturnType<typeof setInterval> | undefined;
  private checkedVersion: string | undefined;
  readonly url: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(
    private readonly options: ServerOptions,
    port: number,
  ) {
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

  private exited(child: ReturnType<typeof Bun.spawn>): boolean {
    return child.exitCode !== null || child.signalCode !== null;
  }

  private launch(): ReturnType<typeof Bun.spawn> {
    if (this.child !== undefined && !this.exited(this.child)) return this.child;
    if (this.child !== undefined) this.options.warn("owned OpenCode server exited; restarting");
    this.child = Bun.spawn([this.options.binary ?? "opencode", "serve", "--hostname", "127.0.0.1", "--port", new URL(this.url).port], {
      cwd: this.options.root,
      env: this.env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    return this.child;
  }

  private async probe(): Promise<number> {
    const response = await fetch(`${this.url}/api/info`, { headers: this.headers, signal: AbortSignal.timeout(1000) });
    if (!response.ok) return response.status;
    const info: unknown = await response.json();
    if (typeof info !== "object" || info === null || !("version" in info) || typeof info.version !== "string") {
      throw new Error("invalid OpenCode server info");
    }
    if (info.version !== OPENCODE_VERSION && info.version !== this.checkedVersion) {
      this.options.warn(`OpenCode ${info.version} differs from supported ${OPENCODE_VERSION}; unknown tools remain denied`);
    }
    this.checkedVersion = info.version;
    return response.status;
  }

  private async healthy(): Promise<void> {
    const child = this.launch();
    let status = 0;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      try {
        status = await this.probe();
        if (status >= 200 && status < 300) return;
      } catch {
        if (this.exited(child)) throw new Error(`owned OpenCode server exited (${child.exitCode ?? child.signalCode})`);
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
  const binary = options.binary ?? "opencode";
  if (Bun.which(binary, { PATH: options.env["PATH"] ?? Bun.env["PATH"] ?? "" }) === null) throw new OpenCodeMissingError(binary);
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const port = reservation.port;
  await reservation.stop(true);
  if (port === undefined) throw new Error("cannot allocate OpenCode port");
  const server = new OwnedServer(options, port);
  try {
    await server.start();
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}
