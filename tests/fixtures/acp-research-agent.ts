import { appendFileSync } from "node:fs";

export const ACP_RESEARCH_AGENT = true;

const TURN_MS = 400;

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function argument(name: string): string {
  const at = process.argv.indexOf(name);
  return at < 0 ? "" : (process.argv[at + 1] ?? "");
}

function promptText(params: unknown): string {
  const prompt = typeof params === "object" && params !== null ? (params as { prompt?: unknown }).prompt : undefined;
  const first: unknown = Array.isArray(prompt) ? prompt[0] : undefined;
  const text = typeof first === "object" && first !== null ? (first as { text?: unknown }).text : undefined;
  return typeof text === "string" ? text : "";
}

function note(log: string, entry: Record<string, unknown>): void {
  if (log !== "") appendFileSync(log, `${JSON.stringify(entry)}\n`);
}

async function turn(log: string, params: unknown): Promise<string> {
  const topic = /^Topic: (.*)$/m.exec(promptText(params))?.[1] ?? "";
  note(log, { event: "start", topic, cwd: process.cwd() });
  await Bun.sleep(TURN_MS);
  note(log, { event: "end", topic });
  return `Findings on ${topic}: three sourced facts.`;
}

if (import.meta.main) {
  const log = argument("--log");
  let buffer = "";
  for await (const chunk of Bun.stdin.stream()) {
    buffer += new TextDecoder().decode(chunk);
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim() === "") continue;
      const message: { id?: number; method?: string; params?: unknown } = JSON.parse(line);
      if (message.id === undefined) continue;
      const id = message.id;
      if (message.method === "initialize") send({ jsonrpc: "2.0", id, result: { protocolVersion: 1 } });
      else if (message.method === "session/new") send({ jsonrpc: "2.0", id, result: { sessionId: `ses-${String(process.pid)}` } });
      else if (message.method === "session/prompt") {
        const text = await turn(log, message.params);
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: "ses", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
        });
        send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      }
    }
  }
}
