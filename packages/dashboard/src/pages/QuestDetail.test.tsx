import { afterAll, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type QuestDetail, type TranscriptSession } from "../api";
import * as transcript from "../transcript";
import { Detail } from "./QuestDetail";
import { ToastProvider } from "../components/Toast";

const window = new Window({ url: "http://quest.test" });
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  ResizeObserver: window.ResizeObserver,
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

function runningStep(bot: string, enteredAt: number): QuestDetail["steps"][number] {
  return {
    id: "review", kind: "agent", stage: "review", bot, status: "running", enteredAt,
    needs: [], on: {}, attempts: 2, detail: null, outputFile: null, updatedAt: enteredAt,
    loops: { fail: 0, revise: 0, timeout: 0 }, retries: 0, resumes: 0, timeoutMin: null, maxWaitMin: null,
  };
}

function logSession(id: string, agent: string, started: number): TranscriptSession {
  return {
    sessionId: id, agent, title: agent, created: started, cost: 0,
    entries: [{ kind: "prompt", ts: started, text: "Work", truncated: false }],
  };
}

test("quest links share repository context while approval preserves its raw-text option", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const text = "**Approval content** [spec](https://example.test/spec) #64";
  const pull = "https://github.com/team/project/pull/64";
  client.setQueryData(["quest", "q"], {
    ...quest, stage: "review",
    facts: { "pr.repo": "team/project", "pr.number": 64, "pr.url": pull, "artifact.url": "file:///tmp/artifact" },
    plan: { state: "approval", text, pendingQuestions: null, questions: [], questionRounds: 0, revisionRounds: 1 },
    steps: [{ ...runningStep("reviewer", 1), detail: "**Steps**: #64 and #65." }],
  } satisfies QuestDetail);
  client.setQueryData(["transcript", "q"], { sessions: [] });
  client.setQueryData(["timeline", "q"], { transitions: [], costs: [] });
  setHttpClient(createApiClient("http://quest.test", async () => Response.json({ forms: [] })));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><Detail id="q" onClose={() => undefined} /></ToastProvider></QueryClientProvider>));
    const plan = host.querySelector('[aria-label="Plan preview"]');
    expect(plan?.querySelector("strong")?.textContent).toBe("Approval content");
    expect(plan?.querySelector('a[href="https://example.test/spec"]')?.textContent).toBe("spec");
    expect(plan?.querySelector('a[href$="/pull/64"]')?.textContent).toBe("#64");
    const raw = [...host.querySelectorAll("button")].find((button) => button.textContent === "Raw text");
    await act(async () => raw?.click());
    expect(plan?.querySelector("pre")?.textContent).toBe(text);
    expect(plan?.querySelector("a")).toBeNull();
    expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes("Approve plan"))).toBe(true);
    const anchors = () => [...host.querySelectorAll<HTMLAnchorElement>("a")];
    expect(anchors().find((link) => link.textContent === "Open PR")?.href).toBe(pull);
    const step = host.querySelector('[aria-label="Step review"]');
    expect(step?.querySelector("strong")?.textContent).toBe("Steps");
    expect(step?.querySelector('a[href$="/pull/64"]')?.textContent).toBe("#64");
    expect(step?.querySelector('a[href$="/issues/65"]')?.textContent).toBe("#65");
    const details = [...host.querySelectorAll("button,summary")].find((element) => element.textContent?.trim() === "Details");
    await act(async () => (details as HTMLElement | undefined)?.click());
    expect(anchors().some((link) => link.href.startsWith("file:") || link.href.startsWith("openchamber:"))).toBe(false);
    const blocked = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-inline-link]")];
    await act(async () => blocked().find((button) => button.textContent?.includes("artifact"))?.click());
    expect(host.querySelector("[aria-live=polite]")?.textContent).toContain("local file links");
    await act(async () => blocked().find((button) => button.textContent === "Open in OpenChamber")?.click());
    expect(host.querySelector("[aria-live=polite]")?.textContent).toContain("OpenChamber links");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});

test("running logs follow the current agent step rather than the persistent implementer conversation", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const builder = logSession("builder-session", "qa-implementer", 10);
  const oldReview = logSession("old-review", "qa-reviewer", 20);
  const currentReview = logSession("current-review", "qa-reviewer", 110);
  const active: QuestDetail = {
    ...quest, sessionId: builder.sessionId, activity: "active", status: "working",
    stage: "review", needsHumanReason: null, steps: [runningStep("qa-reviewer", 100)],
  };
  client.setQueryData(["quest", "q"], active);
  client.setQueryData(["transcript", "q"], { sessions: [builder, oldReview] });
  client.setQueryData(["timeline", "q"], { transitions: [], costs: [] });
  setHttpClient(createApiClient("http://quest.test", async () => Response.json({ forms: [] })));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Detail id="q" onClose={() => undefined} /></QueryClientProvider>));
    expect(host.querySelectorAll("[data-log-running]")).toHaveLength(0);
    await act(async () => { client.setQueryData(["transcript", "q"], { sessions: [builder, oldReview, currentReview] }); await Bun.sleep(10); });
    expect(host.querySelectorAll('[data-log-session="current-review"] [data-log-running]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-log-session="builder-session"] [data-log-running]')).toHaveLength(0);
    expect(host.querySelectorAll('[data-log-session="old-review"] [data-log-running]')).toHaveLength(0);
    await act(async () => { client.setQueryData(["quest", "q"], { ...active, steps: [runningStep("qa-reviewer", 200)] }); await Bun.sleep(10); });
    expect(host.querySelectorAll("[data-log-running]")).toHaveLength(0);
    const resumedReview = { ...currentReview, entries: [...currentReview.entries, { kind: "prompt", ts: 210, text: "Continue", truncated: false }] };
    await act(async () => { client.setQueryData(["transcript", "q"], { sessions: [builder, oldReview, resumedReview] }); await Bun.sleep(10); });
    expect(host.querySelectorAll("[data-log-running]")).toHaveLength(1);
    expect(host.querySelector('[data-log-session="current-review"]:last-child [data-log-running]')).not.toBeNull();
    await act(async () => { client.setQueryData(["quest", "q"], { ...active, steps: [{ ...runningStep("qa-reviewer", 100), kind: "tool" }] }); await Bun.sleep(10); });
    expect(host.querySelectorAll("[data-log-running]")).toHaveLength(0);
    await act(async () => { client.setQueryData(["quest", "q"], { ...active, steps: [{ ...runningStep("qa-reviewer", 100), status: "success" }] }); await Bun.sleep(10); });
    expect(host.querySelectorAll("[data-log-running]")).toHaveLength(0);
    await act(async () => { client.setQueryData(["quest", "q"], { ...active, activity: "blocked" }); await Bun.sleep(10); });
    expect(host.querySelectorAll("[data-log-running]")).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
