export const ACP_FAKE_SERVER = true;

function send(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

if (import.meta.main) {
  let buf = "";
  for await (const chunk of Bun.stdin.stream()) {
    buf += new TextDecoder().decode(chunk);
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim() === "") continue;
      const msg: unknown = JSON.parse(line);
      if (typeof msg !== "object" || msg === null || !("method" in msg) || !("id" in msg)) continue;
      const method = msg.method;
      const id = msg.id;
      if (method === "initialize") send({ jsonrpc: "2.0", id, result: { protocolVersion: 1 } });
      else if (method === "session/new") send({ jsonrpc: "2.0", id, result: { sessionId: "ses-acp" } });
      else if (method === "session/prompt") {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: "ses-acp", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } } },
        });
        send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      }
    }
  }
}
