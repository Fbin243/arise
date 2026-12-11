import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { setHttpClient, type QuestDetail, type TranscriptSession } from "../api";
import { registryTestDom } from "../components/registry-test-dom";
import { Detail } from "./QuestDetail";
import { Board } from "./QuestBoard";
import { clickDecision, decisionButton, decisionView, quest, runningStep } from "./quest-detail-fixture";

await registryTestDom();
const { createRoot } = await import("react-dom/client");

test("quest links share repository context without offering an OpenChamber control for an existing session", async () => {
  const text = "**Approval content** [spec](https://example.test/spec) #64";
  const pull = "https://github.com/team/project/pull/64";
  const { host, close } = await decisionView({
    ...quest, stage: "review", sessionId: "existing-session",
    facts: { "pr.repo": "team/project", "pr.number": 64, "pr.url": pull, "artifact.url": "file:///tmp/artifact" },
    plan: { state: "approval", text, pendingQuestions: null, questions: [], questionRounds: 0, revisionRounds: 1 },
    steps: [{ ...runningStep("reviewer", 1), detail: "**Steps**: #64 and #65." }],
  }, async () => Response.json({ ok: true }));
  try {
    expect(host.querySelector('section[aria-label="Quest detail"] h2')?.textContent).toBe(quest.title);
    expect(host.querySelector('[href^="openchamber://"]')).toBeNull();
    const labels = [...host.querySelectorAll("button, a")].map((control) => control.textContent?.trim());
    expect(labels).not.toContain("Open in OpenChamber");
    const plan = host.querySelector('[aria-label="Plan preview"]');
    expect(plan?.querySelector("strong")?.textContent).toBe("Approval content");
    expect(plan?.querySelector('a[href="https://example.test/spec"]')?.textContent).toBe("spec");
    expect(plan?.querySelector('a[href$="/pull/64"]')?.textContent).toBe("#64");
    await act(async () => decisionButton(host, "Raw text").click());
    expect(plan?.querySelector("pre")?.textContent).toBe(text);
    expect(plan?.querySelector("a")).toBeNull();
    expect(decisionButton(host, "Approve").closest("footer")).not.toBeNull();
    const anchors = [...host.querySelectorAll<HTMLAnchorElement>("a")];
    expect(anchors.find((link) => link.textContent === "Open PR")?.href).toBe(pull);
    const step = host.querySelector('[aria-label="Step review"]');
    expect(step?.querySelector("strong")?.textContent).toBe("Steps");
    expect(step?.querySelector('a[href$="/pull/64"]')?.textContent).toBe("#64");
    expect(step?.querySelector('a[href$="/issues/65"]')?.textContent).toBe("#65");
    expect(anchors.some((link) => link.href.startsWith("file:"))).toBe(false);
    const blocked = [...host.querySelectorAll<HTMLButtonElement>("button[data-inline-link]")];
    await act(async () => blocked.find((button) => button.textContent?.includes("artifact"))?.click());
    expect(host.querySelector("[aria-live=polite]")?.textContent).toContain("local file links");
  } finally {
    await close();
  }
});

test("runtime questions appear once above activity and reply with every field", async () => {
  const working: QuestDetail = { ...quest, lane: "working", status: "working", activity: "active", needsHumanReason: null };
  const long = `Which palette should the sample use? ${"The colours must remain readable on a narrow display. ".repeat(18)} Final detail.`;
  const field = { key: "colour", title: long, type: "string", custom: false, options: [{ value: "green", label: "Green" }] };
  const form = { id: "first", sessionID: "session", title: "Paint sample", fields: [field, { ...field, key: "finish", title: "Pick finishes", type: "multiselect" }] };
  const remaining = { id: "second", sessionID: "session", title: "Another question", fields: [field] };
  const waiting: QuestDetail = { ...quest, activity: "waiting_input", waitingOnRuntime: true, runtimeForms: [form, remaining] };
  let shown: QuestDetail = working;
  let answer: unknown;
  const { host, close, update } = await decisionView(working, async (request) => {
    expect(new URL(request.url).pathname).toBe("/api/quests/q/sessions/session/forms/first/reply");
    answer = await request.json();
    shown = { ...waiting, runtimeForms: [remaining] };
    return Response.json({ ok: true });
  }, () => shown);
  try {
    expect(host.querySelector('[aria-label="Agent questions"]') !== null).toBe(false);
    shown = waiting;
    await update(waiting);
    const panel = host.querySelector('[aria-label="Agent questions"]');
    const activity = host.querySelector('[data-log-session="session"]');
    expect(host.querySelector("header")?.textContent).toContain("Waiting for you");
    if (!panel || !activity) throw new Error("Missing question panel or activity");
    expect(panel.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelectorAll('[aria-label="Agent questions"]')).toHaveLength(1);
    expect(panel.textContent).toContain("Final detail.");
    expect(host.textContent).not.toContain("Guidance for the agent");
    const first = panel.querySelector("form");
    if (!first) throw new Error("Missing first form");
    await act(async () => {
      first.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
      first.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
    });
    const send = first.querySelector("button");
    if (!send) throw new Error("Missing send button");
    expect(send.disabled).toBe(false);
    await clickDecision(send);
    expect(answer).toEqual({ answer: { colour: "green", finish: ["green"] } });
    expect(panel.querySelectorAll("form")).toHaveLength(1);
    expect(panel.textContent).toContain("Another question");
    await update(working);
    expect(host.querySelector('[aria-label="Agent questions"]') !== null).toBe(false);
  } finally {
    await close();
  }
});

test("the board moves a runtime question into Needs you and preserves approval labels", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const working: QuestDetail = { ...quest, lane: "working", status: "working", activity: "active" };
  const approval: QuestDetail = { ...quest, id: "approval", status: "awaiting_approval" };
  const render = (data: QuestDetail) => act(async () => {
    root.render(<Board quests={[data, approval]} onOpen={() => undefined} open={null} />);
  });
  try {
    await render(working);
    expect(host.querySelector('[data-nav-item="q"]')?.textContent).not.toContain("Waiting for you");
    await render({ ...quest, activity: "waiting_input", waitingOnRuntime: true });
    const lane = host.querySelector('[data-nav-item="q"]')?.closest("section");
    expect(lane?.querySelector('[data-nav-item="q"]')?.textContent).toContain("Waiting for you");
    expect(lane?.querySelector('[data-nav-item="approval"]')?.textContent).toContain("awaiting approval");
    await render(working);
    expect(host.querySelector('[data-nav-item="q"]')?.closest("section")?.getAttribute("aria-label")).not.toBe(lane?.getAttribute("aria-label"));
  } finally {
    await act(async () => root.unmount());
  }
});

function logSession(id: string, agent: string, started: number): TranscriptSession {
  return {
    sessionId: id, agent, title: agent, created: started, cost: 0,
    entries: [{ kind: "prompt", ts: started, text: "Work", truncated: false }],
  };
}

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
