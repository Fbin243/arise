import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { setHttpClient, type QuestDetail, type TranscriptSession } from "../api";
import { ToastProvider } from "../components/Toast";
import { Detail } from "./QuestDetail";

export const quest: QuestDetail = {
  id: "q", repoId: "repo", title: "Quest", branch: null, slug: "quest",
  stage: "implement", activity: "blocked", status: "needs_input", lane: "needs_you",
  needsHumanReason: "Needs guidance", worktree: null, pause: null, progress: [], labels: {}, facts: {},
  plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
  sessions: ["session"], sessionId: "session", prompt: "Task", pipeline: "pipeline", route: null,
  events: [], costs: [], steps: [],
};

export function runningStep(bot: string, enteredAt: number): QuestDetail["steps"][number] {
  return {
    id: "review", kind: "agent", stage: "review", bot, status: "running", enteredAt,
    needs: [], on: {}, attempts: 2, detail: null, outputFile: null, input: null, outputs: null, updatedAt: enteredAt,
    loops: { fail: 0, revise: 0, timeout: 0 }, retries: 0, resumes: 0, timeoutMin: null, maxWaitMin: null,
    sessionIds: [],
  };
}

export const session: TranscriptSession = {
  sessionId: "session", agent: "builder", title: "Work", created: 1, cost: 0,
  entries: Array.from({ length: 2000 }, (_, index) => ({ kind: "text", ts: index + 1, text: `Log ${index}`, truncated: false })),
};

export function decisionButton(host: HTMLElement, label: string) {
  const control = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  if (!control) throw new Error(`Missing ${label}`);
  return control;
}

export async function clickDecision(control: HTMLButtonElement) {
  await act(async () => control.click());
  await act(async () => { await Bun.sleep(30); });
}

export async function decisionView(data: QuestDetail, post: (request: Request) => Promise<Response>, refetch?: () => QuestDetail) {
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
    if (new URL(request.url).pathname === "/api/agents") return Response.json({ items: [] });
    if (request.url.endsWith("/timeline")) return Response.json({ transitions: [], costs: [] });
    if (request.url.endsWith("/chat")) return Response.json({ step: null, targets: [], items: [], before: null });
    refreshes += 1;
    return Response.json(refetch?.() ?? client.getQueryData(["quest", "q"]));
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><Detail id="q" onClose={() => undefined} /></ToastProvider></QueryClientProvider>));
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
