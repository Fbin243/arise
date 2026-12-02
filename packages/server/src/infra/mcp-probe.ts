import { procId, procName, resolveRefs } from "@arise/adapters";
import { spawnManaged } from "@arise/sdk/managed-process";
import type { AppEnv } from "../app/env.js";
import type { Mcp } from "@arise/core";

export interface ProbedTool {
  name: string;
  description: string;
}

interface RpcMessage {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

const PROTOCOL = "2025-06-18";

function initialize(id: number) {
  return {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "arise", version: "0" } },
  };
}

const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };
const listTools = (id: number) => ({ jsonrpc: "2.0", id, method: "tools/list", params: {} });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseMessage(text: string): RpcMessage | null {
  try {
    const v: unknown = JSON.parse(text);
    return isRecord(v) ? (v as RpcMessage) : null;
  } catch {
    return null;
  }
}

export function toolsOf(msg: RpcMessage): ProbedTool[] {
  if (msg.error) throw new Error(msg.error.message ?? "tools/list failed");
  const tools = isRecord(msg.result) ? msg.result["tools"] : undefined;
  if (!Array.isArray(tools)) return [];
  return tools.filter(isRecord).map((t) => ({
    name: typeof t["name"] === "string" ? t["name"] : "",
    description: typeof t["description"] === "string" ? t["description"] : "",
  }));
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error(`timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

async function probeStdio(
  command: string,
  args: string[],
  launch: { env: Record<string, string>; inherited: Record<string, string> },
  timeoutMs: number,
): Promise<ProbedTool[]> {
  const proc = await spawnManaged([command, ...args], {
    argv0: procName("mcp", procId(command)),
    env: { ...launch.inherited, ...launch.env },
  });
  const stderr = proc.stderr.pipeTo(new WritableStream());
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const send = (m: unknown) => {
    proc.stdin.write(`${JSON.stringify(m)}\n`);
    return proc.stdin.flush();
  };
  const waitFor = async (id: number): Promise<RpcMessage> => {
    for (;;) {
      const nl = buffer.indexOf("\n");
      if (nl >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        const msg = parseMessage(line);
        if (msg?.id === id) return msg;
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error(`server exited (code ${String(proc.exitCode)})`);
      buffer += decoder.decode(value, { stream: true });
    }
  };
  const run = async () => {
    await send(initialize(1));
    const init = await waitFor(1);
    if (init.error) throw new Error(init.error.message ?? "initialize failed");
    await send(initialized);
    await send(listTools(2));
    return toolsOf(await waitFor(2));
  };
  try {
    return await withTimeout(run(), timeoutMs, () => proc.kill());
  } finally {
    proc.kill();
    await Promise.all([proc.exited, stderr]);
    reader.releaseLock();
  }
}

function fromSse(text: string, id: number): RpcMessage | null {
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const msg = parseMessage(line.slice(5).trim());
    if (msg?.id === id) return msg;
  }
  return null;
}

async function probeHttp(url: string, headers: Record<string, string>, timeoutMs: number): Promise<ProbedTool[]> {
  const signal = AbortSignal.timeout(timeoutMs);
  let session: string | null = null;
  const post = async (body: unknown, id: number | null): Promise<RpcMessage | null> => {
    const res = await fetch(url, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session === null ? {} : { "mcp-session-id": session }),
        ...headers,
      },
      body: JSON.stringify(body),
    });
    session = res.headers.get("mcp-session-id") ?? session;
    const text = await res.text();
    if (!res.ok && id !== null) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    if (id === null) return null;
    return (res.headers.get("content-type") ?? "").includes("text/event-stream") ? fromSse(text, id) : parseMessage(text);
  };
  const init = await post(initialize(1), 1);
  if (init?.error) throw new Error(init.error.message ?? "initialize failed");
  await post(initialized, null);
  const list = await post(listTools(2), 2);
  if (list === null) throw new Error("no tools/list response");
  return toolsOf(list);
}

export async function probeMcp(m: Mcp, env: AppEnv, timeoutMs = 10000): Promise<ProbedTool[]> {
  const lookup = (name: string): string | undefined => env.get(name);
  if (m.command !== undefined) {
    return await probeStdio(m.command, m.args, { env: resolveRefs(m.env, lookup), inherited: env.inherited() }, timeoutMs);
  }
  if (m.url !== undefined) return await probeHttp(m.url, resolveRefs(m.headers, lookup), timeoutMs);
  throw new Error(`mcp ${m.id} needs command or url`);
}
