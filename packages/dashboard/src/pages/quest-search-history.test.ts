import { afterEach, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { act, createElement } from "react";
import { http, type Quest, setHttpClient } from "../api";
import { registryTestDom } from "../components/registry-test-dom";
import { navigate } from "../router";
import { useRoute } from "../use-route";
import { LANE_PAGE } from "./QuestBoard";
import { QuestsPage } from "./QuestsPage";

const { window, render } = await registryTestDom();
const originalClient = http();

afterEach(() => {
  setHttpClient(originalClient);
});

function quest(id: string, title: string): Quest {
  return {
    id, title, repoId: "repo", branch: null, slug: id, stage: "done", activity: "inactive",
    status: "done", lane: "done", needsHumanReason: null, approvalRequest: null, worktree: null, pause: null,
    progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0,
    startedAt: null, updatedAt: 0,
  };
}

function RoutedPage() {
  const route = useRoute();
  if (route.tab === "quests") return createElement(QuestsPage, { route });
  return createElement("h1", null, "Pipelines");
}

async function board(quests = [quest("one", "Refresh board"), quest("two", "Refresh pipelines")], state: object | null = null) {
  window.history.pushState(state, "", "#/quests");
  setHttpClient(createApiClient(window.location.origin, async (input) => {
    if (new URL(String(input)).pathname === "/api/quests") return Response.json(quests);
    return Response.json([]);
  }));
  return render(createElement(RoutedPage));
}

function search(host: HTMLElement): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Search quests"]');
  if (!input) throw new Error("Missing quest search");
  return input;
}

async function enter(host: HTMLElement, value: string) {
  const input = search(host);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function visitFresh(tab: "quests" | "pipelines") {
  await act(async () => {
    navigate(tab);
    window.history.replaceState(null, "");
    await window.happyDOM.waitUntilComplete();
  });
}

async function traverse(direction: "back" | "forward") {
  await act(async () => {
    window.history[direction]();
    await window.happyDOM.waitUntilComplete();
  });
}

function expectResults(host: HTMLElement, ids: string[], count: string) {
  expect([...host.querySelectorAll("[data-nav-item]")].map((card) => card.getAttribute("data-nav-item"))).toEqual(ids);
  expect(host.querySelector("search [role=status]")?.textContent).toBe(count);
}

test("Back and Forward restore each quest board visit's exact search", async () => {
  const entry = { marker: "original" };
  const host = await board(undefined, entry);
  const original = search(host);
  const firstQuery = "  ReFrEsH   board ";
  const secondQuery = "refresh pipelines";
  const entries = window.history.length;
  const url = window.location.href;
  await enter(host, firstQuery);
  expect(search(host).value).toBe(firstQuery);
  expectResults(host, ["one"], "1 of 2");
  expect(window.history.length).toBe(entries);
  expect(window.location.href).toBe(url);
  await visitFresh("pipelines");
  expect(host.querySelector("h1")?.textContent).toBe("Pipelines");
  expect(host.querySelector('[aria-label="Quest board"]')).toBeNull();

  await traverse("back");
  expect(search(host)).not.toBe(original);
  expect(search(host).value).toBe(firstQuery);
  expectResults(host, ["one"], "1 of 2");
  expect(window.history.state).toMatchObject(entry);

  await traverse("forward");
  expect(host.querySelector("h1")?.textContent).toBe("Pipelines");
  await visitFresh("quests");
  expect(search(host).value).toBe("");
  expectResults(host, ["one", "two"], "2 total");
  await enter(host, secondQuery);
  expectResults(host, ["two"], "1 of 2");
  await traverse("back");
  await traverse("back");
  expect(search(host).value).toBe(firstQuery);
  expectResults(host, ["one"], "1 of 2");
  await traverse("forward");
  await traverse("forward");
  expect(search(host).value).toBe(secondQuery);
  expectResults(host, ["two"], "1 of 2");
});

test("a mounted board resyncs on same-URL traversal and removing text clears the entry", async () => {
  const entry = { marker: "original" };
  const host = await board();
  const original = search(host);
  await enter(host, "refresh board");
  window.history.pushState({ ...entry, questSearch: 42 }, "");
  await traverse("back");
  expect(search(host)).toBe(original);
  expect(search(host).value).toBe("refresh board");
  await traverse("forward");
  expect(search(host)).toBe(original);
  expect(search(host).value).toBe("");
  expectResults(host, ["one", "two"], "2 total");
  await enter(host, "refresh pipelines");
  await enter(host, "");
  expect(window.history.state).toEqual(entry);
  await traverse("back");
  expect(search(host).value).toBe("refresh board");
  await traverse("forward");
  expect(search(host).value).toBe("");
  expectResults(host, ["one", "two"], "2 total");
});

test("clearing filters from the empty results state removes the saved search", async () => {
  const host = await board();
  await enter(host, "no matches");
  expectResults(host, [], "0 of 2");
  expect(window.history.state).toHaveProperty("questSearch", "no matches");
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Clear filters"]')?.click());
  expect(search(host).value).toBe("");
  expect(window.history.state).not.toHaveProperty("questSearch");
  await visitFresh("pipelines");
  await traverse("back");
  expect(search(host).value).toBe("");
  expectResults(host, ["one", "two"], "2 total");
});

test("restoring search over 10,000 quests keeps the board paged", async () => {
  const quests = Array.from({ length: 10_000 }, (_, index) => quest(
    `quest-${String(index)}`, index % 2 === 0 ? "Refresh archived board" : "Refresh active board",
  ));
  const host = await board(quests);
  const mounted = () => host.querySelectorAll("[data-nav-item]");
  expect(mounted()).toHaveLength(LANE_PAGE);
  await enter(host, "refresh archived");
  await visitFresh("pipelines");
  await traverse("back");
  expect(search(host).value).toBe("refresh archived");
  expect(host.querySelector("search [role=status]")?.textContent).toBe("5000 of 10000");
  expect(mounted()).toHaveLength(LANE_PAGE);
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Show more in Quest done"]')?.click());
  expect(mounted()).toHaveLength(LANE_PAGE * 2);
});
