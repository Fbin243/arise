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

const planApproval: QuestDetail = {
  ...quest,
  needsHumanReason: null,
  plan: { state: "approval", text: "Review the **backup procedure**.", pendingQuestions: null, questions: [], questionRounds: 0, revisionRounds: 1 },
};

for (const [label, path, body] of [
  ["Approve", "/api/quests/q/decide", { choice: "approve" }],
  ["Reject", "/api/quests/q/stop", { reason: "rejected by human" }],
] as const) {
  test(`plan review precedes ${label} and uses the existing decision API`, async () => {
    const calls: unknown[] = [];
    const view = await decisionView(planApproval, async (request) => {
      calls.push([new URL(request.url).pathname, await request.json()]);
      return Response.json({ ok: true });
    });
    try {
      const content = view.host.querySelector("strong");
      const control = decisionButton(view.host, label);
      expect(content?.textContent).toBe("backup procedure");
      expect(Boolean(content && content.compareDocumentPosition(control) & 4)).toBe(true);
      expect(control.closest("footer")).not.toBeNull();
      expect(view.host.querySelectorAll(`[title="${label}"]`)).toHaveLength(1);
      await clickDecision(control);
      expect(calls).toEqual([[path, body]]);
    } finally {
      await view.close();
    }
  });
}

async function decisionView(data: QuestDetail, post: (request: Request) => Promise<Response>) {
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

function decisionButton(host: HTMLElement, label: string) {
  const control = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  if (!control) throw new Error(`Missing ${label}`);
  return control;
}

async function clickDecision(control: HTMLButtonElement) {
  await act(async () => control.click());
  await act(async () => { await Bun.sleep(30); });
}

test("plan changes preserve a draft on failure and serialize all panel decisions", async () => {
  const replies = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  const calls: unknown[] = [];
  const turns = spyOn(transcript, "transcriptTurns");
  const view = await decisionView(planApproval, async (request) => {
    const reply = replies[calls.length];
    calls.push([new URL(request.url).pathname, await request.json()]);
    return reply?.promise ?? Response.json({ error: "Duplicate request" }, { status: 409 });
  });
  try {
    const feedback = view.host.querySelector<HTMLTextAreaElement>('[aria-label="Request changes to the plan"]');
    if (!feedback) throw new Error("Missing plan feedback");
    const approve = decisionButton(view.host, "Approve");
    const reject = decisionButton(view.host, "Reject");
    const changes = decisionButton(view.host, "Request changes");
    const count = turns.mock.calls.length;
    expect(count).toBeGreaterThan(0);
    await edit(feedback, "Keep the backup");
    await act(async () => { changes.click(); approve.click(); reject.click(); changes.click(); });
    await act(async () => { await Bun.sleep(10); });
    expect(calls).toEqual([["/api/quests/q/message", { text: "Keep the backup" }]]);
    expect(approve.disabled && reject.disabled && changes.disabled && feedback.disabled).toBe(true);
    expect(view.host.querySelector("footer [role=status]")?.textContent).toContain("Submitting");
    expect(view.host.querySelector("strong")?.textContent).toBe("backup procedure");
    await act(async () => {
      replies[0]?.resolve(Response.json({ error: "Try again" }, { status: 503 }));
      await Bun.sleep(30);
    });
    expect(view.host.querySelector("footer [role=alert]")?.textContent).toBe("Try again");
    expect(feedback.value).toBe("Keep the backup");
    expect(changes.disabled).toBe(false);
    expect(turns.mock.calls.length).toBe(count);
    await clickDecision(changes);
    await act(async () => {
      replies[1]?.resolve(Response.json({ ok: true }));
      await Bun.sleep(30);
    });
    expect(calls).toEqual(Array.from({ length: 2 }, () => ["/api/quests/q/message", { text: "Keep the backup" }]));
    expect(view.host.querySelector("footer [role=alert]")).toBeNull();
    expect(feedback.value).toBe("");
    expect(view.refreshes()).toBeGreaterThan(0);
    expect(turns.mock.calls.length).toBe(count);
  } finally {
    turns.mockRestore();
    await view.close();
  }
});

for (const [first, second, path, body] of [
  ["Approve", "Stop", "/api/quests/q/decide", { choice: "approve" }],
  ["Reject", "Stop", "/api/quests/q/stop", { reason: "rejected by human" }],
  ["Stop", "Approve", "/api/quests/q/stop", {}],
] as const) {
  test(`${first} blocks a concurrent ${second} across the toolbar and panel`, async () => {
    const reply = Promise.withResolvers<Response>();
    const calls: unknown[] = [];
    const view = await decisionView(planApproval, async (request) => {
      calls.push([new URL(request.url).pathname, await request.json()]);
      return reply.promise;
    });
    try {
      const start = decisionButton(view.host, first);
      const competing = decisionButton(view.host, second);
      expect(start.disabled || competing.disabled).toBe(false);
      await act(async () => { start.click(); competing.click(); });
      await clickDecision(competing);
      expect(calls).toEqual([[path, body]]);
      expect(competing.disabled).toBe(true);
      const result = first === "Stop" ? Response.json({ ok: true }) : Response.json({ error: "Unavailable" }, { status: 503 });
      await act(async () => { reply.resolve(result); await Bun.sleep(30); });
      expect(competing.disabled).toBe(false);
    } finally {
      reply.resolve(Response.json({ ok: true }));
      await view.close();
    }
  });
}

const questions: QuestDetail = {
  ...quest,
  status: "awaiting_answers",
  plan: {
    state: "asking", text: null, pendingQuestions: null, questionRounds: 1, revisionRounds: 0,
    questions: [
      { number: 1, text: "Which backup?", options: [{ key: "A", label: "Nightly" }], recommended: "A" },
      { number: 2, text: "Which window?", options: [{ key: "A", label: "Weekend" }], recommended: "During low traffic" },
    ],
  },
};

test("questions show all recommendations and route Approve and Reject through their existing endpoints", async () => {
  const calls: unknown[] = [];
  const view = await decisionView(questions, async (request) => {
    calls.push([new URL(request.url).pathname, await request.json()]);
    return Response.json({ error: "Could not submit" }, { status: 503 });
  });
  try {
    const review = view.host.querySelector('[aria-label="Decision details"]');
    expect(review?.textContent).toContain("Which backup?");
    expect(review?.textContent).toContain("Which window?");
    expect(review?.textContent?.match(/Recommended/g)).toHaveLength(2);
    expect(review?.textContent).toContain("Recommended: During low traffic");
    expect(view.host.querySelector("footer")?.textContent).toContain("Reject stops the quest.");
    await clickDecision(decisionButton(view.host, "Approve"));
    expect(view.host.querySelector("footer [role=alert]")?.textContent).toBe("Could not submit");
    await clickDecision(decisionButton(view.host, "Reject"));
    expect(calls).toEqual([
      ["/api/quests/q/decide", { choice: "answer", note: "yes all" }],
      ["/api/quests/q/stop", { reason: "rejected by human" }],
    ]);
    if (!questions.plan) throw new Error("Missing questions fixture");
    await view.update({ ...questions, plan: { ...questions.plan, questionRounds: 2 } });
    expect(view.host.querySelector("footer [role=alert]")).toBeNull();
    expect(view.host.querySelector("section[aria-labelledby] h3")?.textContent).toBe("Questions · round 2");
  } finally {
    await view.close();
  }
});

test("individual and custom question answers survive a failed submission and can be resent", async () => {
  const calls: unknown[] = [];
  const view = await decisionView(questions, async (request) => {
    calls.push(await request.json());
    return calls.length === 1 ? Response.json({ error: "Answer failed" }, { status: 503 }) : Response.json({ ok: true });
  });
  try {
    await clickDecision(decisionButton(view.host, "A)NightlyRecommended"));
    await clickDecision(decisionButton(view.host, "Type your own answer"));
    const input = view.host.querySelector<HTMLInputElement>('[aria-label="Your answer"]');
    if (!input) throw new Error("Missing custom answer");
    await edit(input, "  Wednesday  ");
    await clickDecision(decisionButton(view.host, "OK"));
    expect(view.host.querySelector("footer [role=alert]")?.textContent).toBe("Answer failed");
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toContain("Wednesday");
    await clickDecision(decisionButton(view.host, "Send answers"));
    expect(calls).toEqual(Array.from({ length: 2 }, () => ({ choice: "answer", note: "1A; 2: Wednesday" })));
  } finally {
    await view.close();
  }
});

test("freeform answers preserve their draft when approval fails and refresh the quest after saving", async () => {
  if (!questions.plan) throw new Error("Missing questions fixture");
  const data = { ...questions, plan: { ...questions.plan, questions: [], pendingQuestions: "Describe the rollout." } };
  const calls: unknown[] = [];
  const reply = Promise.withResolvers<Response>();
  const view = await decisionView(data, async (request) => {
    calls.push(await request.json());
    return calls.length === 1 ? reply.promise : Response.json({ ok: true });
  });
  try {
    const answers = view.host.querySelector<HTMLTextAreaElement>('[aria-label="Your answers"]');
    if (!answers) throw new Error("Missing freeform answers");
    const send = decisionButton(view.host, "Send answers");
    expect(send.disabled).toBe(true);
    expect(view.host.querySelector('[aria-label="Decision details"] pre')?.textContent).toBe("Describe the rollout.");
    await edit(answers, "Use a canary");
    await act(async () => { decisionButton(view.host, "Approve").click(); send.click(); });
    await act(async () => { await Bun.sleep(10); });
    expect(send.disabled && answers.disabled).toBe(true);
    expect(calls).toEqual([{ choice: "answer", note: "yes all" }]);
    await act(async () => { reply.resolve(Response.json({ error: "Unavailable" }, { status: 503 })); await Bun.sleep(30); });
    expect(answers.value).toBe("Use a canary");
    expect(send.disabled).toBe(false);
    await clickDecision(send);
    expect(calls).toEqual([{ choice: "answer", note: "yes all" }, { choice: "answer", note: "Use a canary" }]);
    expect(view.refreshes()).toBeGreaterThan(0);
  } finally {
    await view.close();
  }
});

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

function gate(id: string, enteredAt: number, updatedAt: number): QuestDetail["steps"][number] {
  return { ...runningStep("", enteredAt), id, kind: "approval", status: "wait", updatedAt };
}

function approvalEvent(ts: number, detail: string): QuestDetail["events"][number] {
  return { id: `request-${ts}`, kind: "approval_requested", ts, detail };
}

test("a needs-you status hint does not hide the first waiting approval behind PR facts", async () => {
  const data: QuestDetail = {
    ...quest, status: "review_required", stage: "deploy",
    facts: { "pr.number": 19, "pr.url": "https://example.org/pr/19" },
    steps: [gate("deploy", 50, 60), { ...gate("merge", 54, 65), kind: "github.merge", status: "halted" }],
    events: [approvalEvent(55, "Deploy the build")],
  };
  const view = await decisionView(data, async () => Response.json({ ok: true }));
  try {
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe("Approve step deploy.Deploy the build");
    await view.update({ ...data, steps: data.steps.slice(0, 1), facts: {} });
    expect(view.host.querySelector("footer")).toBeNull();
    expect(view.host.querySelector('[title="Approve"]')).toBeNull();
    await view.update({ ...data, steps: [] });
    const review = view.host.querySelector('[aria-label="Decision details"]')?.textContent;
    expect(review).toContain("The approval target could not be verified.");
    expect(review).toContain("Related PR #19");
    expect(review).not.toContain("Approve PR #19");
  } finally {
    await view.close();
  }
});

test("pipeline approval shows only the current attempt, scrolls long content, and resets pending state on replacement", async () => {
  const long = "unbroken".repeat(4000);
  const other = { ...gate("old-step", 10, 20), status: "success" } as const;
  const data: QuestDetail = {
    ...quest, status: "awaiting_approval", needsHumanReason: null,
    steps: [other, gate("deploy", 50, 60)],
    events: [approvalEvent(15, "Earlier step"), approvalEvent(30, "Earlier attempt"), approvalEvent(55, `**Ship** ${long}`)],
  };
  const reply = Promise.withResolvers<Response>();
  const view = await decisionView(data, () => reply.promise);
  try {
    const region = view.host.querySelector<HTMLElement>('[aria-label="Decision details"]');
    if (!region) throw new Error("Missing decision scroll area");
    expect(region.textContent).toBe(`Approve step deploy.Ship ${long}`);
    expect(region.querySelector("p strong")?.textContent).toBe("deploy");
    expect(region.tabIndex).toBe(0);
    region.focus();
    expect(document.activeElement).toBe(region);
    expect(region.classList.contains("overflow-y-auto")).toBe(true);
    expect(region.classList.contains("wrap-anywhere")).toBe(true);
    expect(region.className).toContain("max-h-");
    const approve = decisionButton(view.host, "Approve");
    expect(region.contains(approve)).toBe(false);
    expect(region.contains(decisionButton(view.host, "Reject"))).toBe(false);
    await clickDecision(approve);
    expect(approve.disabled).toBe(true);
    await view.update({ ...data, steps: [other, { ...gate("deploy", 80, 90), attempts: 3 }] });
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe("Approve step deploy.No additional details were supplied.");
    expect(decisionButton(view.host, "Approve").disabled).toBe(true);
    expect(decisionButton(view.host, "Stop").disabled).toBe(true);
    expect(view.host.querySelector("footer [role=status]")?.textContent).toBe("");
    await act(async () => { reply.resolve(Response.json({ error: "Old decision failed" }, { status: 503 })); await Bun.sleep(30); });
    expect(view.host.querySelector("footer [role=alert]")).toBeNull();
    expect(decisionButton(view.host, "Approve").disabled).toBe(false);
    expect(decisionButton(view.host, "Stop").disabled).toBe(false);
    await view.update({ ...data, events: [...data.events, approvalEvent(56, "  "), approvalEvent(70, "Another request")] });
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe("Approve step deploy.No additional details were supplied.");
    await view.update({ ...data, steps: [gate("deploy", 50, 60), gate("publish", 52, 65)] });
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe("Approve step deploy.No additional details were supplied.");
    const merge = { ...gate("merge", 40, 50), kind: "github.merge", status: "halted" } as const;
    await view.update({ ...data, facts: { "pr.number": 19 }, steps: [merge, gate("deploy", 50, 60)] });
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toContain("The approval target could not be verified.");
    await view.update({ ...data, steps: [], stage: "release" });
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe(
      "Quest stage: release. The approval target could not be verified.No additional details were supplied.",
    );
  } finally {
    await view.close();
  }
});

test("PR approval uses quest facts and does not appear outside the existing approval lane", async () => {
  const url = "https://example.org/owner/repo/pull/87";
  const facts = { "pr.number": 87, "pr.url": url, "pr.repo": "owner/repo", "plan.text": "Validate the **migration**." };
  const merge = { ...gate("merge", 0, 10), kind: "github.merge", status: "halted" } as const;
  const data = { ...quest, facts, steps: [merge], needsHumanReason: "Checks need a decision" };
  const view = await decisionView(data, async () => Response.json({ ok: true }));
  try {
    const region = view.host.querySelector('[aria-label="Decision details"]');
    expect(region?.textContent).toContain("PR #87 · owner/repo");
    expect(region?.textContent).toContain("Checks need a decision");
    expect(region?.querySelector("strong")?.textContent).toBe("migration");
    expect(region?.querySelector("a")?.getAttribute("href")).toBe(url);
    const pipeline = { ...data, status: "awaiting_approval", steps: [gate("deploy", 10, 20)], events: [approvalEvent(15, "Deploy the build")] };
    await view.update(pipeline);
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe("Approve step deploy.Deploy the build");
    await view.update({ ...pipeline, steps: [merge, ...pipeline.steps], facts: { ...facts, "pr.summary": "Explicit PR summary" } });
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toContain("Explicit PR summary");
    await view.update({ ...data, prompt: "", facts: { "pr.number": 87, "pr.url": url } });
    const missing = view.host.querySelector('[aria-label="Decision details"]');
    expect(missing?.textContent).toContain("PR #87 · Quest");
    expect(missing?.textContent).toContain("No additional details were supplied.");
    await view.update({ ...data, lane: "waiting" });
    expect(view.host.querySelector("footer")).toBeNull();
    expect(view.host.querySelector('[title="Approve"]')).toBeNull();
    expect(decisionButton(view.host, "Reject").closest("footer")).toBeNull();
    expect(decisionButton(view.host, "Stop")).toBeDefined();
  } finally {
    await view.close();
  }
});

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
