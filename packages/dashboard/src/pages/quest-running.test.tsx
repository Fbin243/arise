import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { useQuery } from "@tanstack/react-query";
import { act, useState } from "react";
import { setHttpClient, type QuestDetail } from "../api";
import { registryTestDom } from "../components/registry-test-dom";
import { ToastProvider } from "../components/Toast";
import { changeMatcher } from "../live-changes";
import { RefreshScheduler } from "../live-scheduler";
import { questListOptions } from "../quest-queries";
import { Board } from "./QuestBoard";
import { Detail } from "./QuestDetail";
import { decisionButton, quest, runningStep } from "./quest-detail-fixture";

const { mount, window } = await registryTestDom();

function QuestBoard() {
  const { data } = useQuery(questListOptions);
  return <Board quests={data ?? []} open={null} onOpen={() => undefined} />;
}

function scriptQuest(running: boolean): QuestDetail {
  const status = running ? "running" : "idle";
  const step = {
    ...runningStep("worker", 0),
    id: "execute",
    kind: "script",
    bot: null,
    status: running ? "running" as const : "pending" as const,
  };
  return {
    ...quest, activity: "idle", lane: "working", status, needsHumanReason: null, sessions: [], sessionId: null,
    stage: step.id, progress: [{ id: step.id, status: step.status }], steps: [step],
  };
}

async function waitFor(container: HTMLElement, selector: string) {
  const deadline = performance.now() + 15_000;
  while (!container.querySelector(selector) && performance.now() < deadline) {
    await act(async () => { await Bun.sleep(25); });
  }
  return container.querySelector(selector);
}

test("a quest step notice refreshes the board, detail badge and pipeline graph to Running", async () => {
  let data = scriptQuest(false);
  const reads: string[] = [];
  setHttpClient(createApiClient("http://registry.test", async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/api/quests" || pathname === `/api/quests/${quest.id}`) {
      reads.push(pathname);
      return Response.json(pathname === "/api/quests" ? [data] : data);
    }
    if (pathname.endsWith("/transcript")) return Response.json({ sessions: [] });
    return Response.json({ transitions: [], costs: [] });
  }));
  const { container, client } = await mount(
    <ToastProvider><QuestBoard /><Detail id={quest.id} onClose={() => undefined} /></ToastProvider>,
  );
  const scheduler = new RefreshScheduler(client, () => true);
  const board = '[aria-label="Hunting"]';
  const detail = '[aria-label="Quest detail"] header';
  const graph = '[aria-label="Quest pipeline graph"]';
  try {
    expect(await waitFor(container, `${graph} button[aria-label="execute: pending"]`), container.textContent ?? "").not.toBeNull();
    expect(container.querySelector(board)?.textContent).toContain("idle");
    expect(container.querySelector(detail)?.textContent).toContain("idle");

    data = scriptQuest(true);
    await act(async () => scheduler.request(changeMatcher('[{"entity":"quest_steps","entity_id":"q","questId":null}]')));

    const node = await waitFor(container, `${graph} button[aria-label="execute: running"]`);
    expect(node?.querySelectorAll(".sys-loader [data-rune]")).toHaveLength(3);
    expect(node?.classList.contains("animate-pulse")).toBe(false);
    for (const scope of [board, detail]) {
      const badge = container.querySelector(`${scope} span[class~="border-accent/50"].text-accent.uppercase`);
      expect(badge?.textContent).toBe("running");
    }
    expect(reads.filter((path) => path === "/api/quests")).toHaveLength(2);
    expect(reads.filter((path) => path === `/api/quests/${quest.id}`)).toHaveLength(2);
  } finally {
    scheduler.stop();
  }
}, 40_000);

const detailHeader = '[aria-label="Quest detail"] header';
const stopDialog = 'dialog[aria-label="Stop quest?"]';
const stopPath = `/api/quests/${quest.id}/stop`;
const stopButton = '[aria-label="Quest detail"] button[aria-label="Stop"]';
const rejectButton = '[aria-label="Quest detail"] button[aria-label="Reject"]';

function completedQuest(): QuestDetail {
  const data = scriptQuest(true);
  return {
    ...data, status: "done", activity: "exited", lane: "done", stage: "done",
    progress: data.progress.map((step) => ({ ...step, status: "success" })),
    steps: data.steps.map((step) => ({ ...step, status: "success" })),
  };
}

function mockStop(initial = scriptQuest(true)) {
  const requests: { method: string; path: string }[] = [];
  let response = Promise.withResolvers<Response>();
  let data = initial;
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    const { pathname } = new URL(String(input));
    if (init?.method === "POST") {
      requests.push({ method: init.method, path: pathname });
      if (pathname === stopPath) return response.promise;
    }
    if (pathname === `/api/quests/${quest.id}`) return Response.json(data);
    if (pathname === "/api/quests/another") return Response.json({ ...scriptQuest(true), id: "another", title: "Another quest" });
    if (pathname.endsWith("/transcript")) return Response.json({ sessions: [] });
    return Response.json({ transitions: [], costs: [] });
  }));
  return {
    requests,
    setQuest: (next: QuestDetail) => { data = next; },
    fail: () => {
      response.resolve(Response.json({ error: "Stop temporarily unavailable" }, { status: 503 }));
      response = Promise.withResolvers<Response>();
    },
    complete: () => {
      data = {
        ...data,
        status: "terminated",
        activity: "exited",
        lane: "done",
        stage: "done",
        progress: data.progress.map((step) => ({ ...step, status: "halted" })),
        steps: data.steps.map((step) => ({ ...step, status: "halted" })),
      };
      response.resolve(Response.json({ ok: true }));
    },
  };
}

async function openStop(container: HTMLElement) {
  const stop = await waitFor(container, stopButton);
  if (!(stop instanceof HTMLElement)) throw new Error("Missing quest toolbar Stop");
  await act(async () => stop.click());
}

function activeStopDialog(container: HTMLElement) {
  const dialog = container.querySelector<HTMLDialogElement>(`${stopDialog}[data-state="open"]`);
  if (!dialog) throw new Error("Missing Stop quest dialog");
  return dialog;
}

async function expectDoneWithoutStop(container: HTMLElement) {
  const badge = await waitFor(container, `${detailHeader} span.text-ok`);
  expect(badge?.textContent).toBe("done");
  expect(container.querySelectorAll(`${stopButton}, ${rejectButton}`).length).toBe(0);
}

test("completed quest detail offers neither Stop nor Reject", async () => {
  const { requests } = mockStop(completedQuest());
  const { container } = await mount(<ToastProvider><Detail id={quest.id} onClose={() => undefined} /></ToastProvider>);

  await expectDoneWithoutStop(container);
  const details = Array.from(container.querySelectorAll("summary")).find((summary) => summary.textContent === "Details");
  await act(async () => details?.click());
  expect(details?.closest("details")?.open).toBe(false);
  expect(container.querySelector(stopDialog)).toBeNull();
  expect(requests).toEqual([]);
}, 40_000);

test("Stop requires confirmation and refreshes only after submitting the selected quest's stop request", async () => {
  const { requests, complete } = mockStop();
  const { container } = await mount(<ToastProvider><Detail id={quest.id} onClose={() => undefined} /></ToastProvider>);
  const expectStillRunning = () => {
    expect(requests).toEqual([]);
    expect(container.querySelector(`${detailHeader} span`)?.textContent).toBe("running");
  };
  await openStop(container);
  expectStillRunning();
  const dialog = activeStopDialog(container);
  expect(dialog.querySelector("h2")?.textContent).toBe("Stop quest?");
  expect(dialog.textContent).toContain(quest.title);
  expect(dialog.textContent).toContain(`Quest ID: ${quest.id}`);
  expect(dialog.textContent).toContain("interrupts this quest’s work and marks it as terminated");

  await act(async () => decisionButton(dialog, "Cancel").click());
  expect(container.querySelector(`${stopDialog}[data-state="open"]`)).toBeNull();
  expectStillRunning();
  await openStop(container);
  await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
  expect(container.querySelector(`${stopDialog}[data-state="open"]`)).toBeNull();
  expectStillRunning();

  await openStop(container);
  const confirm = decisionButton(activeStopDialog(container), "Stop quest");
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  expect(requests).toEqual([{ method: "POST", path: stopPath }]);
  expect(confirm.disabled).toBe(true);
  expect(activeStopDialog(container).querySelector('[role="status"]')?.textContent).toBe("Submitting stop request…");
  expect(container.querySelector(`${detailHeader} span`)?.textContent).toBe("running");

  await act(async () => complete());
  expect((await waitFor(container, '[aria-live="polite"] [data-state="open"]'))?.textContent).toContain("Stop request submitted.");
  expect(await waitFor(container, `${detailHeader} span[class~="text-bad"]`)).not.toBeNull();
  expect(container.querySelector(`${detailHeader} span`)?.textContent).toContain("terminated");
  expect(await waitFor(container, 'button[aria-label="execute: halted"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="Quest detail"] p.border-bad')).toBeNull();
  expect(container.querySelector(`${stopDialog}[data-state="open"]`)).toBeNull();
  expect(container.querySelector(stopButton)).toBeNull();
  expect(container.querySelector(rejectButton)).toBeNull();
  expect(requests).toEqual([{ method: "POST", path: stopPath }]);
}, 40_000);

test("a failed Stop shows an inline error and can be retried", async () => {
  const { requests, complete, fail } = mockStop();
  const { container } = await mount(<ToastProvider><Detail id={quest.id} onClose={() => undefined} /></ToastProvider>);
  await openStop(container);
  const dialog = activeStopDialog(container);
  const confirm = decisionButton(dialog, "Stop quest");

  await act(async () => confirm.click());
  await act(async () => fail());
  expect((await waitFor(dialog, '[role="alert"]'))?.textContent).toContain("Stop temporarily unavailable");
  expect(dialog.querySelector('[role="status"]')?.textContent).toBe("");
  expect(confirm.disabled).toBe(false);
  expect(requests).toEqual([{ method: "POST", path: stopPath }]);

  await act(async () => confirm.click());
  expect(dialog.querySelector('[role="alert"]')).toBeNull();
  expect(requests).toEqual([{ method: "POST", path: stopPath }, { method: "POST", path: stopPath }]);
  await act(async () => complete());
  expect(await waitFor(container, `${detailHeader} span.text-bad`)).not.toBeNull();
}, 40_000);

test.each(["Cancel", "Escape"])("Stop failure remains visible after dismissing a pending confirmation with %s", async (dismiss) => {
  const { requests, complete, fail } = mockStop();
  const { container } = await mount(<ToastProvider><Detail id={quest.id} onClose={() => undefined} /></ToastProvider>);
  await openStop(container);
  const dialog = activeStopDialog(container);
  await act(async () => decisionButton(dialog, "Stop quest").click());
  expect(dialog.querySelector('[role="status"]')?.textContent).toBe("Submitting stop request…");
  await act(async () => {
    if (dismiss === "Cancel") decisionButton(dialog, "Cancel").click();
    else window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  });
  expect(container.querySelector(`${stopDialog}[data-state="open"]`)).toBeNull();

  await act(async () => fail());
  const alert = await waitFor(container, '[aria-label="Quest detail"] [role="alert"]:not(dialog *)');
  expect(alert?.textContent).toBe("Could not stop quest: Stop temporarily unavailable");
  expect(requests).toEqual([{ method: "POST", path: stopPath }]);

  await openStop(container);
  const retry = activeStopDialog(container);
  expect(retry.querySelector('[role="alert"]')?.textContent).toContain("Stop temporarily unavailable");
  await act(async () => decisionButton(retry, "Stop quest").click());
  expect(retry.querySelector('[role="alert"]')).toBeNull();
  expect(requests).toEqual([{ method: "POST", path: stopPath }, { method: "POST", path: stopPath }]);
  await act(async () => complete());
  expect(await waitFor(container, `${detailHeader} span.text-bad`)).not.toBeNull();
}, 40_000);

test("the quest refresh discards an open Stop confirmation when the quest becomes Done", async () => {
  const { requests, setQuest } = mockStop();
  const { container, client } = await mount(<ToastProvider><Detail id={quest.id} onClose={() => undefined} /></ToastProvider>);
  await openStop(container);
  const staleConfirm = decisionButton(activeStopDialog(container), "Stop quest");
  const refresh = async (data: QuestDetail) => {
    setQuest(data);
    await act(async () => client.invalidateQueries({ queryKey: ["quest", quest.id] }));
  };

  await refresh(completedQuest());
  await expectDoneWithoutStop(container);
  expect(container.querySelector(stopDialog)).toBeNull();
  await act(async () => staleConfirm.click());
  expect(requests).toEqual([]);

  await refresh(scriptQuest(true));
  expect(await waitFor(container, stopButton)).not.toBeNull();
  expect(container.querySelector(stopDialog)).toBeNull();
  expect(requests).toEqual([]);
}, 40_000);

function SwitchableDetail() {
  const [id, setId] = useState(quest.id);
  return <Detail id={id} onClose={() => setId("another")} />;
}

test("Stop confirmation is discarded when the selected quest changes", async () => {
  const { requests } = mockStop();
  const { container } = await mount(<ToastProvider><SwitchableDetail /></ToastProvider>);
  await openStop(container);
  expect(activeStopDialog(container).textContent).toContain(`Quest ID: ${quest.id}`);

  await act(async () => decisionButton(container, "← Back to Kanban").click());
  expect((await waitFor(container, `${detailHeader} h2[title="Another quest"]`))?.textContent).toBe("Another quest");
  expect(container.querySelector(stopDialog)).toBeNull();
  await openStop(container);
  expect(activeStopDialog(container).textContent).toContain("Quest ID: another");
  expect(requests).toEqual([]);
}, 40_000);
