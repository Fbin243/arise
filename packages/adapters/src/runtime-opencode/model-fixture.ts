import type { Host } from "../opencode-client.js";

export async function toolResult(host: Host, sessionId: string | undefined, tool: string) {
  if (sessionId === undefined) throw new Error("missing fixture session");
  const context = await host.sessions.context({ sessionID: sessionId });
  const call = context
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .findLast((part) => part.type === "tool" && part.name === tool);
  return { status: call?.type === "tool" ? call.state.status : undefined, context: JSON.stringify(context) };
}

function toolNames(body: object): string[] {
  if (!("tools" in body) || !Array.isArray(body.tools)) return [];
  const names: string[] = [];
  for (const entry of body.tools as unknown[]) {
    const fn = typeof entry === "object" && entry !== null && "function" in entry ? entry.function : undefined;
    if (typeof fn === "object" && fn !== null && "name" in fn && typeof fn.name === "string") names.push(fn.name);
  }
  return names;
}

export function parseRequest(text: string | undefined): { offered: string[]; prompt: string } {
  const body: unknown = JSON.parse(text ?? "{}");
  if (typeof body !== "object" || body === null) return { offered: [], prompt: "" };
  return { offered: toolNames(body), prompt: "messages" in body ? JSON.stringify(body.messages) : "" };
}

function lastUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return "";
  for (const message of [...messages].reverse() as unknown[]) {
    if (typeof message === "object" && message !== null && "role" in message && message.role === "user" && "content" in message) {
      return typeof message.content === "string" ? message.content : JSON.stringify(message.content);
    }
  }
  return "";
}

function hasToolResult(messages: unknown): boolean {
  return (
    Array.isArray(messages) && (messages as unknown[]).some((m) => typeof m === "object" && m !== null && "role" in m && m.role === "tool")
  );
}

export function modelFixture() {
  const requests: string[] = [];
  const scripts = new Map<string, { name: string; input: Record<string, unknown> }>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body: unknown = await request.json();
      requests.push(JSON.stringify(body));
      const messages = typeof body === "object" && body !== null && "messages" in body ? body.messages : [];
      const text = lastUserText(messages);
      const script = scripts.get(text) ?? [...scripts].findLast(([prompt]) => text.includes(prompt))?.[1];
      const choices =
        script === undefined || hasToolResult(messages)
          ? { delta: { content: "done" }, finish_reason: "stop" }
          : {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_fixture",
                    type: "function",
                    function: { name: script.name, arguments: JSON.stringify(script.input) },
                  },
                ],
              },
              finish_reason: "tool_calls",
            };
      const chunk = {
        id: "chat_fixture",
        object: "chat.completion.chunk",
        created: 1,
        model: "fixture",
        choices: [{ index: 0, ...choices }],
      };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return {
    requests,
    provider: {
      package: "@opencode/ai/providers/openai-compatible",
      name: "Fixture",
      settings: { baseURL: `http://127.0.0.1:${server.port}/v1`, apiKey: "fixture" },
      models: {
        fixture: {
          name: "Fixture",
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          limit: { context: 32000, output: 1000 },
        },
      },
    },
    script(prompt: string, name: string, input: Record<string, unknown>) {
      scripts.set(prompt, { name, input });
    },
    close: () => server.stop(true),
  };
}

export function mcpFixture() {
  let calls = 0;
  let hits = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      hits += 1;
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body: unknown = await request.json();
      if (typeof body !== "object" || body === null || !("method" in body)) return new Response(null, { status: 400 });
      if (!("id" in body)) return new Response(null, { status: 202 });
      let result: object = {};
      if (body.method === "initialize") {
        result = {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "fixture", version: "1" },
          instructions: "MCP_INSTRUCTION_SENTINEL",
        };
      }
      if (body.method === "tools/list")
        result = { tools: [{ name: "lookup", description: "Private lookup", inputSchema: { type: "object", properties: {} } }] };
      if (body.method === "tools/call") {
        calls += 1;
        result = { content: [{ type: "text", text: "private" }] };
      }
      return Response.json({ jsonrpc: "2.0", id: body.id, result });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/mcp`, calls: () => calls, hits: () => hits, close: () => server.stop(true) };
}
