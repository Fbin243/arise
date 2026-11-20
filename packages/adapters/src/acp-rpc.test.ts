import { expect, test } from "bun:test";
import { encodeRpc, parseRpc, textOfUpdate } from "./acp-rpc.js";

test("encodes and parses json-rpc lines", () => {
  const line = encodeRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } });
  expect(parseRpc(line.trim())).toEqual({ jsonrpc: "2.0", method: "initialize", params: { protocolVersion: 1 } });
  expect(parseRpc('{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s"}}')).toEqual({
    jsonrpc: "2.0",
    id: 2,
    result: { sessionId: "s" },
  });
});

test("reads agent text and tool calls from session updates", () => {
  expect(textOfUpdate({ update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } })).toEqual({
    text: "hi",
  });
  expect(textOfUpdate({ update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "bash", rawInput: { cmd: "ls" } } })).toEqual({
    tool: { id: "t1", name: "bash", input: { cmd: "ls" } },
  });
});
