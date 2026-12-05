import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { type CronView, setHttpClient, type WatchInstanceView } from "../api";
import { CronPage } from "../pages/CronPage";
import { parseHash } from "../router";
import { registryTestDom } from "./registry-test-dom";
import { ToastProvider } from "./Toast";

const { render } = await registryTestDom();

const template: CronView = {
  key: "poll",
  id: "poll",
  source: "user",
  path: "/poll.yaml",
  repoId: null,
  repoName: null,
  schedule: "every 1m",
  timezone: null,
  enabled: true,
  concurrency: "skip",
  catchUp: false,
  deliver: [],
  ["then"]: { uses: "script", with: { run: "poll.ts" } },
  temp: null,
  template: true,
  running: false,
  nextRunAt: null,
  upcoming: [],
  lastRun: null,
  problems: [],
  warnings: [],
};

function watch(id: string, overrides: Partial<WatchInstanceView>): WatchInstanceView {
  return {
    id,
    key: null,
    short: id,
    watcherId: template.id,
    watcherKnown: true,
    origin: "user",
    questId: null,
    questTitle: null,
    sessionId: null,
    params: {},
    deliver: null,
    everyMs: 60_000,
    expiresAt: null,
    state: {},
    status: "active",
    running: false,
    stopReason: null,
    lastRunAt: null,
    nextRunAt: null,
    lastRun: null,
    lastError: null,
    runs: 0,
    failures: 0,
    unhealthyAt: null,
    createdAt: 0,
    updatedAt: 0,
    health: { state: "ok", unhealthy: false, lastOkAt: null, detail: "healthy" },
    ...overrides,
  };
}

function card(container: ParentNode, id: string): Element {
  const item = container.querySelector(`li[data-nav-item="${id}"]`);
  if (item === null) throw new Error(`Missing watch instance ${id}`);
  return item;
}

function expectQuestLink(item: Element, label: string, hash: string, id: string) {
  const links = item.querySelectorAll("a");
  expect(links).toHaveLength(1);
  const link = links[0];
  if (link === undefined) throw new Error(`Missing link for ${id}`);
  const href = link.getAttribute("href");
  expect(link.textContent).toBe(label);
  expect(link.hasAttribute("aria-label")).toBe(false);
  expect(link.hasAttribute("aria-labelledby")).toBe(false);
  expect(link.hasAttribute("target")).toBe(false);
  expect(link.tabIndex).toBe(0);
  expect(href).toBe(hash);
  expect(parseHash(href ?? "")).toEqual({ tab: "quests", id });
  link.focus();
  expect(document.activeElement).toBe(link);
}

function expectActions(item: Element, labels: string[]) {
  const buttons = [...item.querySelectorAll("button:not(:disabled)")];
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(labels);
}

async function findInstances(container: ParentNode) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Instances (4 running)");
    if (button !== undefined) return button;
    await act(async () => { await Bun.sleep(10); });
  }
  throw new Error("Missing Instances toggle after loading watches");
}

test("Cron links resolved watch bindings to the exact quest without fetching quests", async () => {
  const title = "Shared quest title";
  const first = "quest-shared-prefix/review #1";
  const second = "quest-shared-prefix/review?2%";
  const missing = "quest-missing-full-id";
  const session = "session-full-id";
  const items = [
    watch("first", { questId: first, questTitle: title }),
    watch("second", { questId: second, questTitle: title, origin: "background" }),
    watch("unresolved", { questId: missing }),
    watch("session", { sessionId: session }),
    watch("unbound", { status: "stopped" }),
  ];
  const requests: string[] = [];
  setHttpClient(
    createApiClient("http://registry.test", async (input) => {
      const path = new URL(String(input)).pathname;
      requests.push(path);
      if (path === "/api/cron") return Response.json({ items: [template] });
      if (path === "/api/watches") return Response.json({ items });
      return Response.json({ items: [] });
    }),
  );

  const container = await render(
    <ToastProvider>
      <CronPage route={{ tab: "cron", id: null }} />
    </ToastProvider>,
  );
  const instances = await findInstances(container);
  expect(instances.getAttribute("aria-expanded")).toBe("false");
  await act(async () => instances.click());
  expect(instances.getAttribute("aria-expanded")).toBe("true");

  const firstCard = card(container, "first");
  const secondCard = card(container, "second");
  expectQuestLink(firstCard, `quest ${first} · ${title}`, "#/quests/quest-shared-prefix%2Freview%20%231", first);
  expectQuestLink(secondCard, `quest ${second} · ${title}`, "#/quests/quest-shared-prefix%2Freview%3F2%25", second);
  expectActions(firstCard, ["Run now", "Reset state", "Runs", "Stop"]);
  expectActions(secondCard, ["Run now", "Reset state", "Runs", "Pause"]);

  const showFinished = container.querySelector<HTMLButtonElement>('button[aria-label="Show finished (1)"]');
  expect(showFinished).not.toBeNull();
  await act(async () => showFinished?.click());
  const unbound = card(container, "unbound");
  expectActions(unbound, ["Restart", "Reset state", "Runs", "Stop"]);
  for (const [item, binding] of [
    [card(container, "unresolved"), `quest ${missing}`],
    [card(container, "session"), `session ${session}`],
    [unbound, "not bound"],
  ] as const) {
    expect([...item.querySelectorAll("p")].map((p) => p.textContent)).toContain(`every 1m · always on · ${binding}`);
    expect(item.querySelector("a")).toBeNull();
  }
  expect(requests.sort()).toEqual(["/api/compiled-triggers", "/api/cron", "/api/watches"]);
});
