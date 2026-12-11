import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { QuestAlerts } from "../../src/components/QuestAlerts";
import { ScrollIndicator } from "../../src/components/ScrollIndicator";
import { ToastProvider } from "../../src/components/Toast";
import { questListOptions } from "../../src/quest-queries";
import { saveNotifications } from "../../src/notifications";
import { TranscriptViewport } from "../../src/TranscriptViewport";
import { ExecutionTimeline } from "../../src/components/ExecutionTimeline";
import { timelineData, timelineTurns } from "./timeline-data";
import { ChatWindowFixture } from "./chat-window";
import { AriseChatFixture } from "./arise-chat";

const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
client.setQueryData(questListOptions.queryKey, []);
saveNotifications(
  Array.from({ length: 100 }, (_, index) => ({
    key: `fixture-${index}`,
    questId: `fixture-${index}`,
    title: `Notification ${index}`,
    text: "A notification above the transcript",
    createdAt: 1_000_000,
    read: false,
  })),
);
const root = document.getElementById("root");
if (root === null) throw new Error("Missing fixture root");
createRoot(root).render(
  window.location.search.includes("global") ? <AriseChatFixture /> :
  window.location.search.includes("chat") ? <ChatWindowFixture /> :
  <QueryClientProvider client={client}>
    <ToastProvider>
      <ScrollIndicator />
      <header className="sticky top-0 z-5 flex h-15 items-center justify-end border-b border-line bg-bg px-6">
        <QuestAlerts />
      </header>
      <main className="p-6">
        <TranscriptViewport open live={false}>
          {window.location.search.includes("timeline") ? <ExecutionTimeline questId="fixture" turns={timelineTurns} timeline={timelineData} activeAgents={undefined} /> : Array.from({ length: 100 }, (_, index) => (
            <details key={index} open>
              <summary className="sticky top-0 z-10 border-b border-line bg-bg-2 p-4">Log group {index}</summary>
              <p className="h-24 p-4">Transcript content {index}</p>
            </details>
          ))}
        </TranscriptViewport>
      </main>
    </ToastProvider>
  </QueryClientProvider>,
);
