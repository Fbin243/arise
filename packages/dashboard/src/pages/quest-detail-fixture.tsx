import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { setHttpClient, type QuestDetail, type TranscriptSession } from "../api";
import { Detail } from "./QuestDetail";

export const session: TranscriptSession = {
  sessionId: "session", agent: "builder", title: "Work", created: 1, cost: 0,
  entries: Array.from({ length: 2000 }, (_, index) => ({ kind: "text", ts: index + 1, text: `Log ${index}`, truncated: false })),
};

export async function decisionView(data: QuestDetail, post: (request: Request) => Promise<Response>) {
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  let refreshes = 0;
  client.setQueryData(["quest", "q"], data);
  client.setQueryData(["transcript", "q"], { sessions: [session] });
  client.setQueryData(["timeline", "q"], { transitions: [], costs: [] });
  setHttpClient(createApiClient("http://quest.test", async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") return post(request);
    if (request.url.endsWith("/transcript")) return Response.json({ sessions: [session] });
    if (request.url.endsWith("/forms")) return Response.json({ forms: [] });
    if (request.url.endsWith("/timeline")) return Response.json({ transitions: [], costs: [] });
    refreshes += 1;
    return Response.json(client.getQueryData(["quest", "q"]));
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><Detail id="q" onClose={() => undefined} /></QueryClientProvider>));
  return {
    host,
    refreshes: () => refreshes,
    update: (next: QuestDetail) => act(async () => {
      client.setQueryData(["quest", "q"], next);
      await Bun.sleep(10);
    }),
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    },
  };
}
