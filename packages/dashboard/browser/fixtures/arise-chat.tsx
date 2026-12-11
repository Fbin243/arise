import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../../src/api";
import { AriseChat } from "../../src/components/AriseChat";
import { NAV } from "../../src/nav";
import type { Route } from "../../src/router";
import { useKeymap } from "../../src/use-keymap";
import { JanitorStatus } from "../../src/components/settings/JanitorSection";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const sessions = [
  { id: "fixture-arise", agent: "arise", title: "Arise quest conversation", questId: "fixture-quest", status: "working", sessionId: null,
    activity: { step: "Tool · registry_validate", startedAt: Date.now() - 61000, finishedAt: null } },
  { id: "fixture-other", agent: "worker", title: "Other agent conversation", questId: "fixture-quest", status: "idle", sessionId: null },
  { id: "fixture-idle", agent: "arise", title: "Inspect the complete deployment configuration and validate every production readiness requirement", questId: null, status: "idle", sessionId: null },
];
function installClient(onSend: (message: string) => void) {
  setHttpClient(createApiClient(window.location.origin, (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/api/janitor") return Promise.resolve(Response.json({ scope: "processes", running: false, last: { completedAt: 1, totalActions: 1, counts: { grace: 1 }, actions: [] } }));
    if (request.method === "POST") return request.json().then((body: unknown) => {
      if (typeof body === "object" && body !== null && "text" in body && typeof body.text === "string") onSend(body.text);
      return Response.json(sessions[0]);
    });
    if (path === "/api/chats") return Promise.resolve(Response.json({ items: sessions }));
    const chat = sessions.find((item) => path === `/api/chats/${item.id}`);
    return Promise.resolve(Response.json(chat ? { chat, messages: [{ id: "reply", role: "agent", text: "Ready to help", ts: 1 }] } : { items: [] }));
  }));
}

export function AriseChatFixture() {
  const [sent, setSent] = useState<string[]>([]);
  installClient((message) => setSent((items) => [...items, message]));
  const [route, setRoute] = useState<Route>({ tab: "quests", id: "fixture-quest" });
  const [action, setAction] = useState("");
  const recordAction = useCallback(() => setAction("other"), []);
  useKeymap({
    onHelp: recordAction, onCloseHelp: recordAction,
    onPalette: recordAction, onModels: recordAction, onNewQuest: recordAction,
  });
  return <QueryClientProvider client={client}>
    <header className="relative z-5 flex justify-end border-b border-line p-2"><JanitorStatus /></header>
    <nav aria-label="Sidebar" className="flex flex-wrap gap-2 p-4">
      {NAV.flatMap((group) => group.items).map((item) =>
        <button type="button" key={item.tab} className="px-3 py-2" onClick={() => setRoute({ tab: item.tab, id: null })}>{item.label}</button>)}
    </nav>
    <main className="p-4">Current page: {route.tab}</main>
    <output aria-label="Sent chat messages">{JSON.stringify(sent)}</output>
    <output aria-label="Other shortcut action">{action}</output>
    <AriseChat route={route} />
  </QueryClientProvider>;
}
