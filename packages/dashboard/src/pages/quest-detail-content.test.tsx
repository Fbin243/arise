import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { setHttpClient, type QuestDetail, type TranscriptSession } from "../api";
import { registryTestDom } from "../components/registry-test-dom";
import { Detail } from "./QuestDetail";
import { decisionButton, decisionView, quest, runningStep } from "./quest-detail-fixture";

await registryTestDom();
const { createRoot } = await import("react-dom/client");

test.each([
  { worktree: "/fixture/worktree", branch: null },
  { worktree: null, branch: "fixture" },
])("workspace detail provides a continuous fill chain for %o", async (workspace) => {
  const { host, close } = await decisionView({ ...quest, ...workspace }, async () => Response.json({ ok: true }));
  try {
    const reveal = host.querySelector("section[data-quest-detail-workspace] > [data-quest-detail-body] > [data-reveal]");
    expect(reveal?.querySelector(":scope > [data-reveal-content] > header h2")?.textContent).toBe(quest.title);
    expect(reveal?.querySelector(":scope > [data-reveal-content] > [data-workdir-browser] > .quest-workspace > .workspace-quest"))
      .not.toBeNull();
  } finally {
    await close();
  }
});

test("quest detail without a worktree or branch keeps the normal layout", async () => {
  const { host, close } = await decisionView(quest, async () => Response.json({ ok: true }));
  try {
    expect(host.querySelector('section[aria-label="Quest detail"] h2')?.textContent).toBe(quest.title);
    expect(host.querySelector("[data-quest-detail-workspace], .quest-workspace")).toBeNull();
  } finally {
    await close();
  }
});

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
