import { afterAll, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type QuestDetail, type TranscriptSession } from "../api";
import * as transcript from "../transcript";
import { Detail } from "./QuestDetail";

const window = new Window({ url: "http://quest.test" });
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const quest: QuestDetail = {
  id: "q", repoId: "repo", title: "Quest", branch: null, slug: "quest",
  stage: "implement", activity: "blocked", status: "needs_input", lane: "needs_you",
  needsHumanReason: "Needs guidance", worktree: null, pause: null, progress: [], labels: {}, facts: {},
  plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
  sessions: ["session"], sessionId: "session", prompt: "Task", pipeline: "pipeline", route: null,
  events: [], costs: [], steps: [],
};
const session: TranscriptSession = {
  sessionId: "session", agent: "builder", title: "Work", created: 1, cost: 0,
  entries: Array.from({ length: 2000 }, (_, index) => ({ kind: "text", ts: index + 1, text: `Log ${index}`, truncated: false })),
};

async function edit(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = input.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(input: Element) {
  await act(async () => { input.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await act(async () => { await Bun.sleep(30); });
}

test("quest drafts survive data refresh and failed submits without rebuilding large log history", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(["quest", "q"], quest);
  client.setQueryData(["transcript", "q"], { sessions: [session] });
  client.setQueryData(["timeline", "q"], { transitions: [], costs: [] });
  let fail = true;
  const messages: unknown[] = [];
  setHttpClient(createApiClient("http://quest.test", async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      messages.push(await request.json());
      return fail ? Response.json({ error: "Please retry" }, { status: 503 }) : Response.json({ ok: true });
    }
    if (request.url.endsWith("/transcript")) return Response.json({ sessions: [session] });
    if (request.url.endsWith("/forms")) return Response.json({ forms: [] });
    return Response.json(quest);
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const turns = spyOn(transcript, "transcriptTurns");
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Detail id="q" onClose={() => undefined} /></QueryClientProvider>));
    const guidance = host.querySelector<HTMLTextAreaElement>('[aria-label="Guidance for the agent"]');
    const steer = host.querySelector<HTMLInputElement>('[aria-label="Steer the agent"]');
    if (!guidance || !steer) throw new Error("Missing quest forms");
    const calls = turns.mock.calls.length;
    for (const character of "keep draft") await edit(guidance, guidance.value + character);
    await edit(steer, "independent draft");
    await act(async () => client.setQueryData(["quest", "q"], { ...quest, title: "Updated quest" }));
    expect(guidance.value).toBe("keep draft");
    expect(steer.value).toBe("independent draft");
    expect(turns.mock.calls.length).toBe(calls);
    expect(host.querySelectorAll("time")).toHaveLength(0);
    await submit(guidance);
    expect(guidance.value).toBe("keep draft");
    expect(host.textContent).toContain("Please retry");
    fail = false;
    await submit(guidance);
    expect(guidance.value).toBe("");
    expect(steer.value).toBe("independent draft");
    await submit(steer);
    expect(steer.value).toBe("");
    expect(messages).toEqual([{ text: "keep draft" }, { text: "keep draft" }, { text: "independent draft" }]);
  } finally {
    turns.mockRestore();
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
