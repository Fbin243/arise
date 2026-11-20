export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

export type JsonRpcIncoming = { jsonrpc: "2.0"; id: number; result?: unknown; error?: { message: string } } | JsonRpcNotification;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function field(rec: Record<string, unknown>, key: string): unknown {
  return rec[key];
}

export function parseRpc(line: string): JsonRpcIncoming | null {
  const rec = asRecord(JSON.parse(line) as unknown);
  if (rec === null || field(rec, "jsonrpc") !== "2.0") return null;
  const method = field(rec, "method");
  if (typeof method === "string") return { jsonrpc: "2.0", method, params: field(rec, "params") };
  const id = field(rec, "id");
  if (typeof id !== "number") return null;
  const err = asRecord(field(rec, "error"));
  const message = err === null ? undefined : field(err, "message");
  const result = field(rec, "result");
  return {
    jsonrpc: "2.0",
    id,
    ...(result === undefined ? {} : { result }),
    ...(typeof message === "string" ? { error: { message } } : {}),
  };
}

export function encodeRpc(msg: JsonRpcRequest | JsonRpcNotification): string {
  return `${JSON.stringify(msg)}\n`;
}

export function textOfUpdate(params: unknown): { text?: string; tool?: { id: string; name: string; input: Record<string, unknown> } } {
  const rec = asRecord(params);
  const update = rec === null ? null : asRecord(field(rec, "update"));
  if (update === null) return {};
  const kind = field(update, "sessionUpdate");
  if (kind === "agent_message_chunk") {
    const content = asRecord(field(update, "content"));
    const textVal = content === null ? undefined : field(content, "text");
    return typeof textVal === "string" ? { text: textVal } : {};
  }
  if (kind === "tool_call") {
    const id = field(update, "toolCallId");
    const name = field(update, "title");
    const input = asRecord(field(update, "rawInput")) ?? {};
    return { tool: { id: typeof id === "string" ? id : "tool", name: typeof name === "string" ? name : "tool", input } };
  }
  return {};
}
