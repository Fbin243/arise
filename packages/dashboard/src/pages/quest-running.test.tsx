import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { useQuery } from "@tanstack/react-query";
import { act } from "react";
import { setHttpClient, type QuestDetail } from "../api";
import { registryTestDom } from "../components/registry-test-dom";
import { ToastProvider } from "../components/Toast";
import { changeMatcher } from "../live-changes";
import { RefreshScheduler } from "../live-scheduler";
import { questListOptions } from "../quest-queries";
import { Board } from "./QuestBoard";
import { Detail } from "./QuestDetail";
import { quest, runningStep } from "./quest-detail-fixture";

const { mount } = await registryTestDom();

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
    expect(node?.classList.contains("animate-pulse")).toBe(true);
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
