import type { AgentEvent, AgentRuntime, AgentStartRequest, RuntimeCapabilities } from "@arise/sdk/ports";
import { encodeRpc, parseRpc, textOfUpdate, type JsonRpcIncoming } from "./acp-rpc.js";

export interface AcpRuntimeSpec {
  id: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  inherited?: () => Record<string, string | undefined>;
  capabilities: RuntimeCapabilities;
}

function spawnEnv(spec: AcpRuntimeSpec): Record<string, string | undefined> | undefined {
  if (spec.inherited !== undefined) return { ...spec.inherited(), ...spec.env };
  return Object.keys(spec.env).length === 0 ? undefined : spec.env;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function sessionIdOf(result: unknown): string {
  if (typeof result !== "object" || result === null) throw new Error("acp session/new returned no session");
  const id = (result as Record<string, unknown>)["sessionId"];
  if (typeof id !== "string" || id === "") throw new Error("acp session/new returned no session");
  return id;
}

function stdoutOf(proc: ReturnType<typeof Bun.spawn>): ReadableStream<Uint8Array> | undefined {
  const out = proc.stdout;
  return out === undefined || typeof out === "number" ? undefined : out;
}

function stdinOf(proc: ReturnType<typeof Bun.spawn>) {
  const stdin = proc.stdin;
  if (stdin === undefined || typeof stdin === "number") throw new Error("acp process has no stdin");
  return stdin;
}

class AcpClient {
  private id = 0;
  private buf = "";
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly updates: JsonRpcIncoming[] = [];
  private readonly stdin: ReturnType<typeof stdinOf>;

  constructor(private readonly proc: ReturnType<typeof Bun.spawn>) {
    this.stdin = stdinOf(proc);
    void this.read();
  }

  private ingest(line: string): void {
    if (line.trim() === "") return;
    const msg = parseRpc(line);
    if (msg === null) return;
    if (!("id" in msg) || typeof msg.id !== "number") {
      this.updates.push(msg);
      return;
    }
    const pending = this.pending.get(msg.id);
    if (pending === undefined) {
      this.updates.push(msg);
      return;
    }
    this.pending.delete(msg.id);
    if (msg.error !== undefined) pending.reject(new Error(msg.error.message));
    else pending.resolve(msg.result);
  }

  private async read(): Promise<void> {
    const stdout = stdoutOf(this.proc);
    if (stdout === undefined) return;
    for await (const chunk of stdout) {
      this.buf += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
      const lines = this.buf.split("\n");
      this.buf = lines.pop() ?? "";
      for (const line of lines) this.ingest(line);
    }
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    this.id += 1;
    const id = this.id;
    const done = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.stdin.write(encodeRpc({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }));
    await this.stdin.flush();
    return done;
  }

  notify(method: string, params?: unknown): void {
    this.stdin.write(encodeRpc({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) }));
    void this.stdin.flush();
  }

  takeUpdates(): JsonRpcIncoming[] {
    return this.updates.splice(0);
  }

  kill(): void {
    this.proc.kill();
    this.stdin.end();
  }

  exited(): Promise<number> {
    return this.proc.exited;
  }
}

function eventsOf(msg: JsonRpcIncoming): AgentEvent[] {
  if (!("method" in msg) || msg.method !== "session/update") return [];
  const mapped = textOfUpdate(msg.params);
  if (mapped.text !== undefined) return [{ type: "text", text: mapped.text }];
  if (mapped.tool !== undefined) return [{ type: "tool_call", id: mapped.tool.id, name: mapped.tool.name, input: mapped.tool.input }];
  return [];
}

export function createAcpRuntime(spec: AcpRuntimeSpec): AgentRuntime {
  const clients = new Map<string, AcpClient>();
  return {
    id: spec.id,
    capabilities: spec.capabilities,
    async *start(req: AgentStartRequest): AsyncIterable<AgentEvent> {
      const env = spawnEnv(spec);
      const proc = Bun.spawn([spec.command, ...spec.args], {
        cwd: req.directory,
        ...(env === undefined ? {} : { env }),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const client = new AcpClient(proc);
      clients.set(req.runId, client);
      try {
        await client.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
        const sessionId = sessionIdOf(await client.request("session/new", { cwd: req.directory, mcpServers: [] }));
        await client.request("session/prompt", { sessionId, prompt: [{ type: "text", text: req.prompt }] });
        const pending = client.takeUpdates().flatMap(eventsOf);
        client.kill();
        await client.exited();
        yield* pending;
        yield { type: "done", runId: sessionId };
      } catch (err) {
        client.kill();
        yield { type: "error", message: errorText(err) };
        yield { type: "done", runId: req.runId };
      } finally {
        clients.delete(req.runId);
      }
    },
    abort(runId) {
      const client = clients.get(runId);
      if (client !== undefined) {
        client.notify("session/cancel", {});
        client.kill();
        clients.delete(runId);
      }
      return Promise.resolve();
    },
  };
}

export function resolveAcpEnv(
  env: string[] | Record<string, string>,
  lookup: (name: string) => string | undefined,
): Record<string, string> {
  if (!Array.isArray(env)) return { ...env };
  const out: Record<string, string> = {};
  for (const name of env) {
    const value = lookup(name);
    if (value !== undefined) out[name] = value;
  }
  return out;
}
