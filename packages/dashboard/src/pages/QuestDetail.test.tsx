import { afterAll, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type QuestDetail } from "../api";
import * as transcript from "../transcript";
import { Detail } from "./QuestDetail";
import { clickDecision, decisionButton, decisionView, quest, runningStep, session } from "./quest-detail-fixture";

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

test("quest evidence failures survive refreshes and reset when the image source changes", async () => {
  const source = "https://github.com/demo/evidence/blob/arise-evidence/proof.png?raw=true";
  const data = { ...quest, prompt: `![Evidence](${source})\n\n![Unsafe](data:image/png;base64,AAAA)` };
  const view = await decisionView(data, () => Promise.resolve(Response.json({})));
  try {
    const image = () => view.host.querySelector('img[alt="Evidence"]');
    expect(image()?.getAttribute("src")).toBe(source);
    await act(async () => image()?.dispatchEvent(new Event("error")));
    expect(image()?.getAttribute("src")).toBe(`/api/quests/q/evidence-image?${new URLSearchParams({ source })}`);
    await act(async () => image()?.dispatchEvent(new Event("error")));
    await view.update({ ...data, updatedAt: 10 });
    expect(image()).toBeNull();
    const statuses = [...view.host.querySelectorAll('[role="status"]')];
    expect(statuses.find((node) => node.textContent?.includes("Image unavailable: Evidence"))?.querySelector("a")?.href).toBe(source);
    expect(statuses.find((node) => node.textContent?.includes("Image unavailable: Unsafe"))?.querySelector("a")).toBeNull();
    await view.update({ ...data, prompt: "![Evidence](/public.png)" });
    expect(image()?.getAttribute("src")).toBe("/public.png");
    await act(async () => image()?.dispatchEvent(new Event("error")));
    expect(image()).toBeNull();
    expect(view.host.querySelector('a[href="http://quest.test/public.png"]')?.textContent).toBe("Open original image");
  } finally {
    await view.close();
  }
});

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
      if (label === "Reject") await clickDecision(decisionButton(view.host, "Reject quest"));
      expect(calls).toEqual([[path, body]]);
    } finally {
      await view.close();
    }
  });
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

function dispatchDecision(control: HTMLButtonElement) {
  if (control.type === "submit") control.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  else control.click();
}

for (const [first, second, path, body] of [
  ["Approve", "Stop quest", "/api/quests/q/decide", { choice: "approve" }],
  ["Reject quest", "Stop quest", "/api/quests/q/stop", { reason: "rejected by human" }],
  ["Stop quest", "Approve", "/api/quests/q/stop", {}],
  ["Approve", "Re-arise", "/api/quests/q/decide", { choice: "approve" }],
  ["Re-arise", "Approve", "/api/quests/q/restart", {}],
  ["Approve", "Restart", "/api/quests/q/decide", { choice: "approve" }],
  ["Restart", "Approve", "/api/quests/q/restart", { fromStart: true }],
] as const) {
  test(`${first} blocks a concurrent ${second} across the toolbar and panel`, async () => {
    const reply = Promise.withResolvers<Response>();
    const calls: unknown[] = [];
    const confirmation = [first, second].find((label) => label === "Restart" || label === "Stop quest");
    const blocked = confirmation === "Restart" || first === "Re-arise" || second === "Re-arise";
    const data = blocked ? {
      ...quest,
      facts: { "pr.number": 19, "pr.url": "https://example.org/pr/19" },
      steps: [{ ...gate("merge", 40, 50), kind: "github.merge", status: "halted" as const }],
    } : planApproval;
    const view = await decisionView(data, async (request) => {
      calls.push([new URL(request.url).pathname, await request.json()]);
      return reply.promise;
    });
    try {
      if (confirmation) await clickDecision(decisionButton(view.host, confirmation === "Restart" ? "Restart from beginning" : "Stop"));
      if (first === "Reject quest") await clickDecision(decisionButton(view.host, "Reject"));
      const start = decisionButton(view.host, first);
      const competing = decisionButton(view.host, second);
      expect(start.disabled || competing.disabled).toBe(false);
      await act(async () => { dispatchDecision(start); dispatchDecision(competing); });
      await act(async () => { dispatchDecision(competing); await Bun.sleep(30); });
      expect(calls).toEqual([[path, body]]);
      expect(competing.disabled).toBe(true);
      if (blocked) expect(decisionButton(view.host, "Restart from beginning").disabled).toBe(true);
      const result = first === "Stop quest" || first === "Restart" ? Response.json({ ok: true }) : Response.json({ error: "Unavailable" }, { status: 503 });
      await act(async () => { reply.resolve(result); await Bun.sleep(30); });
      expect(competing.disabled).toBe(false);
      if (first === "Restart" || first === "Stop quest") expect(view.host.querySelector('dialog[data-state="open"]')).toBeNull();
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
    await clickDecision(decisionButton(view.host, "Reject quest"));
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
    expect(view.host.querySelector('[aria-label="Decision details"] [aria-label="Open questions"]')?.textContent).toBe("Describe the rollout.");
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
    const send = steer?.closest("form")?.querySelector<HTMLButtonElement>('button[aria-label="Send"]');
    if (!guidance || !steer || !send) throw new Error("Missing quest forms or Send button");
    expect([send.type, send.title, send.classList.contains("icon-action")]).toEqual(["submit", "Send", true]);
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
    expect([guidance.value, steer.value]).toEqual(["", "independent draft"]);
    await clickDecision(send);
    expect(steer.value).toBe("");
    expect(messages).toEqual([{ text: "keep draft" }, { text: "keep draft" }, { text: "independent draft" }]);
  } finally {
    turns.mockRestore();
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});

function gate(id: string, enteredAt: number, updatedAt: number): QuestDetail["steps"][number] {
  return { ...runningStep("", enteredAt), id, kind: "approval", status: "wait", updatedAt };
}

function approvalEvent(ts: number, detail: string): QuestDetail["events"][number] {
  return { id: `request-${ts}`, kind: "approval_requested", ts, detail };
}

test("rejecting a pipeline approval requires confirmation and refreshes the terminated quest", async () => {
  const data: QuestDetail = {
    ...quest, status: "awaiting_approval", stage: "deploy", needsHumanReason: null,
    steps: [gate("deploy", 50, 60)], events: [approvalEvent(55, "Deploy the build")],
  };
  const terminated: QuestDetail = { ...data, status: "terminated", lane: "done", activity: "exited", stage: "failed" };
  const calls: unknown[] = [];
  const reply = Promise.withResolvers<Response>();
  const view = await decisionView(data, async (request) => {
    calls.push([request.method, new URL(request.url).pathname, await request.json()]);
    return reply.promise;
  }, () => terminated);
  try {
    const reject = decisionButton(view.host, "Reject");
    const dialog = () => view.host.querySelector<HTMLDialogElement>('dialog[aria-label="Reject quest?"][open]');
    const status = () => view.host.querySelector('section[aria-label="Quest detail"] header .uppercase')?.textContent;
    expect(status()).toBe("awaiting approval");
    expect(view.host.querySelector('[aria-label="Decision details"]')?.textContent).toBe("Approve step deploy.Deploy the build");
    await clickDecision(reject);
    expect(calls).toEqual([]);
    expect(dialog()?.textContent).toContain("Rejecting will terminate this quest.");
    await clickDecision(decisionButton(view.host, "Cancel"));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(reject);
    expect(calls).toEqual([]);
    expect(status()).toBe("awaiting approval");
    expect(view.refreshes()).toBe(0);
    await clickDecision(reject);
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(reject);
    expect(calls).toEqual([]);
    await clickDecision(reject);
    const confirm = decisionButton(view.host, "Reject quest");
    await act(async () => { dispatchDecision(confirm); dispatchDecision(confirm); });
    await act(async () => { await Bun.sleep(30); });
    expect(dialog()).toBeNull();
    expect(calls).toEqual([["POST", "/api/quests/q/stop", { reason: "rejected by human" }]]);
    expect(view.host.querySelector("footer [role=status]")?.textContent).toContain("Submitting");
    await act(async () => { reply.resolve(Response.json({ ok: true })); await Bun.sleep(30); });
    expect(view.refreshes()).toBeGreaterThan(0);
    expect(status()).toBe("terminated");
    expect(view.host.querySelector('[aria-label="Decision details"]')).toBeNull();
  } finally {
    reply.resolve(Response.json({ ok: true }));
    await view.close();
  }
});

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
    await clickDecision(decisionButton(view.host, "Reject"));
    expect(view.host.querySelector('dialog[aria-label="Reject quest?"][open]')).not.toBeNull();
    await view.update({ ...data, steps: [other, { ...gate("deploy", 80, 90), attempts: 3 }] });
    expect(view.host.querySelector('dialog[aria-label="Reject quest?"]')).toBeNull();
    await view.update(data);
    const currentApprove = decisionButton(view.host, "Approve");
    await clickDecision(currentApprove);
    expect(currentApprove.disabled).toBe(true);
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
    await view.update({ ...data, facts: { ...facts, "pr.url": "file:///tmp/pull-request" } });
    const blockedLink = decisionButton(view.host, "PR #87");
    expect(blockedLink.closest('[aria-label="Decision details"]')).not.toBeNull();
    await clickDecision(blockedLink);
    expect(view.host.querySelector("[aria-live=polite]")?.textContent).toContain("local file links");
    await view.update({ ...data, lane: "waiting" });
    expect(view.host.querySelector("footer")).toBeNull();
    expect(view.host.querySelector('[title="Approve"]')).toBeNull();
    expect(decisionButton(view.host, "Reject").closest("footer")).toBeNull();
    expect(decisionButton(view.host, "Stop")).toBeDefined();
  } finally {
    await view.close();
  }
});
