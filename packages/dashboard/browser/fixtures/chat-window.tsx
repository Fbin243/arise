import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChatThread } from "../../src/components/ChatThread";
import { ChatWindow } from "../../src/components/ChatWindow";
import { ScrollIndicator } from "../../src/components/ScrollIndicator";

const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false, staleTime: Infinity } } });
client.setQueryData(["chat", "fixture-chat"], {
  chat: { id: "fixture-chat", agent: "arise", status: "working", sessionId: "fixture-session" },
  messages: [],
});
client.setQueryData(["chat-transcript", "fixture-chat"], {
  sessions: [{
    sessionId: "fixture-session", agent: "arise", title: "Chat fixture", created: 1, cost: 0,
    entries: [
      { kind: "prompt", ts: 1, text: "Inspect the full log", truncated: false },
      { kind: "reasoning", ts: 2, text: "**Revising prompt text**", truncated: false },
      { kind: "reasoning", ts: 3, text: "**Detailed analysis**\n\nFirst reasoning paragraph.\n\nLast reasoning paragraph.", truncated: false },
      { kind: "reasoning", ts: 4, text: "Incomplete source", truncated: true },
      { kind: "tool", ts: 5, name: `arise-${"long-tool-name-".repeat(12)}-END`, summary: "user", input: "{}", output: "Full tool output", status: "completed", truncated: false },
    ],
  }],
});

export function ChatWindowFixture() {
  return <QueryClientProvider client={client}>
    <ScrollIndicator />
    <ChatWindow open title="Agent chat">
      <ChatThread id="fixture-chat" />
    </ChatWindow>
  </QueryClientProvider>;
}
