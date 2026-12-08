import { afterAll, expect, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import type { QuestDetail } from "./api";
import * as markdown from "./markdown-content";
import { type Decision, decisionOf } from "./decision-context";
import { DecisionPanel } from "./DecisionPanel";

const window = new Window({ url: "http://quest.test" });
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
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

const source = "\n# Rollout\n\nConfirm **backups**.\n\n- Test restore\n\n```sh\ncheck backup\n```\n\n" +
  "| Step | Owner |\n| --- | --- |\n| Restore | Ops |\n\n[Runbook](https://example.com/runbook)\n\n  \t";
const quest: QuestDetail = {
  id: "q", repoId: "repo", title: "Quest", branch: null, slug: "quest",
  stage: "plan", activity: "blocked", status: "needs_input", lane: "needs_you",
  needsHumanReason: null, worktree: null, pause: null, progress: [], labels: {}, facts: {},
  plan: { state: "approval", text: source, pendingQuestions: null, questions: [], questionRounds: 0, revisionRounds: 1 },
  fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
  sessions: [], sessionId: null, prompt: "Task", pipeline: "pipeline", route: null, events: [], costs: [], steps: [],
};

function harness() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  return {
    host,
    render: (data = quest, selected?: Decision) => act(async () => {
      const decision = selected ?? decisionOf(data);
      if (!decision) throw new Error("Missing approval fixture");
      root.render(createElement(QueryClientProvider, { client }, createElement(DecisionPanel, { id: data.id, decision })));
    }),
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    },
  };
}

test("approval plans render Markdown with the quest prompt's external link behavior", async () => {
  const { host, render, close } = harness();
  try {
    await render();
    expect(host.querySelector("h1")?.textContent).toBe("Rollout");
    expect(host.querySelector("strong")?.textContent).toBe("backups");
    expect(host.querySelector("ul > li")?.textContent).toBe("Test restore");
    expect(host.querySelector('[data-language="sh"] pre > code')?.textContent).toBe("check backup");
    expect(host.querySelector("table th")?.textContent).toBe("Step");
    expect(host.querySelector("table td")?.textContent).toBe("Restore");
    const link = host.querySelector("a");
    expect(link?.textContent).toBe("Runbook");
    expect(link?.getAttribute("href")).toBe("https://example.com/runbook");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")?.split(" ").sort()).toEqual(["noopener", "noreferrer"]);
  } finally {
    await close();
  }
});

test("both modes share a focusable scroll area; a new revision resets the view but keeps feedback", async () => {
  const { host, render, close } = harness();
  try {
    await render();
    const region = host.querySelector<HTMLElement>('[role="region"][aria-label="Plan preview"]');
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-pressed]');
    const feedback = host.querySelector("textarea");
    if (!region || !toggle || !feedback || !quest.plan) throw new Error("Missing approval preview controls");
    expect(region.tabIndex).toBe(0);
    region.focus();
    expect(document.activeElement).toBe(region);
    expect(region.className).toContain("max-h-");
    expect(region.classList.contains("overflow-y-auto")).toBe(true);
    expect(region.querySelector("table")?.parentElement?.classList.contains("overflow-x-auto")).toBe(true);
    expect(region.querySelector("h1")?.textContent).toBe("Rollout");
    expect(host.querySelector("section > div > h3")?.textContent).toBe("Plan · revision 1");
    expect(region.contains(toggle)).toBe(false);
    expect(region.contains(feedback)).toBe(false);
    expect(toggle.textContent).toBe("Raw text");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.textContent).toBe("Raw text");
    expect(region.querySelector("pre")?.textContent).toBe(source);
    expect(region.querySelector("pre")?.classList.contains("whitespace-pre-wrap")).toBe(true);
    expect(region.querySelector("pre")?.classList.contains("wrap-anywhere")).toBe(true);
    expect(region.querySelector("a, strong, table")).toBeNull();
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(region.querySelector("strong")?.textContent).toBe("backups");
    await act(async () => {
      toggle.click();
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(feedback, "Keep this draft");
      feedback.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await render({ ...quest, plan: { ...quest.plan } });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await render({ ...quest, plan: { ...quest.plan, revisionRounds: 2 } });
    expect(host.querySelector("button[aria-pressed]")?.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector('[aria-label="Plan preview"] strong')?.textContent).toBe("backups");
    expect(host.textContent).toContain("Plan · revision 2");
    expect(host.querySelector("textarea")?.value).toBe("Keep this draft");
    expect(host.querySelector<HTMLButtonElement>("textarea + div button")?.disabled).toBe(false);
  } finally {
    await close();
  }
});

test("empty plan approval identifies the revision and has an explicit fallback", async () => {
  const { host, render, close } = harness();
  try {
    if (!quest.plan) throw new Error("Missing plan fixture");
    await render({ ...quest, plan: { ...quest.plan, text: " \n " } });
    expect(host.querySelector("section > div > h3")?.textContent).toBe("Plan · revision 1");
    expect(host.querySelector('[aria-label="Plan preview"]')?.textContent).toBe("No additional details were supplied.");
    expect(host.querySelector("footer")?.textContent).toContain("Approve");
  } finally {
    await close();
  }
});

test("typing feedback and refreshing the same plan do not reparse a long preview", async () => {
  const { host, render, close } = harness();
  const renderer = spyOn(markdown, "markdownLinks");
  try {
    if (!quest.plan) throw new Error("Missing plan fixture");
    const plan = { ...quest.plan, text: `${source}\n\n${"A long plan paragraph.\n\n".repeat(1000)}` };
    await render({ ...quest, plan });
    const feedback = host.querySelector("textarea");
    if (!feedback) throw new Error("Missing feedback field");
    expect(renderer).toHaveBeenCalledTimes(1);
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(feedback, "Draft");
      feedback.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector<HTMLButtonElement>("textarea + div button")?.disabled).toBe(false);
    await render({ ...quest, plan: { ...plan }, updatedAt: 1 });
    expect(renderer).toHaveBeenCalledTimes(1);
    await render({ ...quest, plan: { ...plan, text: "**Updated plan**" }, updatedAt: 2 });
    expect(host.querySelector("strong")?.textContent).toBe("Updated plan");
  } finally {
    renderer.mockRestore();
    await close();
  }
});

test("pipeline approval shows a PNG screenshot inline in its preview only", async () => {
  const { host, render, close } = harness();
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1cAAAAASUVORK5CYII=";
  const decision = {
    kind: "pipeline" as const, key: "gate", step: "gate", heading: "Pipeline approval",
    text: `![Outside preview](${png})`,
    preview: `**Final UI**\n\n![Final state](${png})\n\n![External](https://example.com/image.png)\n\n![SVG](data:image/svg+xml;base64,PHN2Zy8+)\n\n![Invalid PNG](data:image/png;base64,SGVsbG8=)`,
  };
  try {
    await render(quest, decision);
    const preview = host.querySelector('[aria-label="Decision details"]');
    expect(preview?.querySelector(".markdown-arise strong")?.textContent).toBe("Final UI");
    expect(preview?.querySelector('img[alt="Final state"]')?.getAttribute("src")).toBe(png);
    const images = [...(preview?.querySelectorAll("img[src]") ?? [])];
    expect(images.map((image) => image.getAttribute("alt"))).toEqual(["Final state"]);
    expect(host.querySelector("footer")?.textContent).toContain("Approve");
  } finally {
    await close();
  }
});
