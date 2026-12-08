import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type Quest } from "../api";
import { navigate } from "../router";
import { ScopeProvider } from "../scope";
import { Shell } from "../Shell";
import { useRoute } from "../use-route";
import { QuestsPage } from "./QuestsPage";

const window = new Window({ url: "http://quests.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  Node: window.Node,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  MutationObserver: window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(() => act(cleanup));
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function session(index: number) {
  return {
    sessionId: `s${String(index)}`,
    questId: `q${String(index)}`,
    questTitle: `Quest ${String(index)}`,
    pipeline: "p",
    step: "work",
    bot: "builder",
    model: "m/x",
    runs: 1,
    tokens: 10,
    usd: 0.01,
    firstAt: 1,
    lastAt: 2,
  };
}

function QuestScreen({ withShell }: { withShell: boolean }) {
  const route = useRoute();
  const page = route.tab === "quests" ? <QuestsPage route={route} /> : <h1>Settings</h1>;
  return withShell ? <Shell route={route}>{page}</Shell> : page;
}

async function render(withShell = false, quests: Quest[] = []) {
  const paths: string[] = [];
  const requests: unknown[] = [];
  setHttpClient(
    createApiClient("http://quests.test", async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      paths.push(url.pathname);
      if (url.pathname === "/api/requests" && request.method === "POST") {
        requests.push(await request.json());
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/sessions") return Response.json(Array.from({ length: 1000 }, (_, index) => session(index)));
      if (url.pathname === "/api/quests") return Response.json(quests);
      if (url.pathname === "/api/health/doctor") return Response.json({ checks: [] });
      if (url.pathname.startsWith("/api/quests/")) return Response.json({ error: "Missing quest" }, { status: 404 });
      if (["/api/repos", "/api/providers"].includes(url.pathname)) return Response.json([]);
      return Response.json({ items: [] });
    }),
  );
  window.localStorage.clear();
  window.history.replaceState(null, "", "#/quests?test=home");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    client.clear();
    container.remove();
  };
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ScopeProvider>
          <QuestScreen withShell={withShell} />
        </ScopeProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await Bun.sleep(30);
  });
  return { container, paths, requests };
}

function toggle(container: HTMLElement, name: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Quests view"] button')].find((button) => button.textContent === name);
}

test("the board view never queries sessions; the sessions view windows 1000 of them", async () => {
  const { container, paths } = await render();
  expect(paths).not.toContain("/api/sessions");
  expect(toggle(container, "Board")?.getAttribute("aria-pressed")).toBe("true");
  await act(async () => toggle(container, "Sessions")?.click());
  await act(async () => {
    await Bun.sleep(30);
  });
  expect(paths.filter((path) => path === "/api/sessions")).toHaveLength(1);
  expect(container.querySelector('input[aria-label="Search sessions"]')).not.toBeNull();
  const rows = container.querySelectorAll("[data-nav-item]");
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(100);
  await act(async () => toggle(container, "Board")?.click());
  expect(container.querySelector('input[aria-label="Search sessions"]')).toBeNull();
  expect(container.querySelector('input[aria-label="Search quests"]') ?? container.textContent).toBeTruthy();
});

function required<T extends HTMLElement>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (element === null) throw new Error(`Missing ${selector}`);
  return element;
}

const promptSelector = 'input[aria-label="Quest prompt"]';

test("board cards show the human reason once without a Stuck badge or duplicate doctor error", async () => {
  const message = "OpenCode did not produce a completed terminal assistant response";
  const quest: Quest = {
    id: "blocked", repoId: null, title: "Blocked task", branch: null, slug: "blocked", stage: "work",
    activity: "idle", status: "awaiting_approval", lane: "needs_you", needsHumanReason: `error: ${message}`, worktree: null,
    pause: null, progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: 0, updatedAt: 0,
    doctor: { stuck: [{ reason: "gate", detail: `Blocked: error: ${message}`, step: null, evidence: [], count: 1, key: "blocked" }], reminders: [] },
  };
  const { container } = await render(false, [quest]);
  const card = required(container, '[data-nav-item="blocked"]');
  expect(card.textContent?.split(message)).toHaveLength(2);
  expect(card.textContent).not.toContain("Stuck");
  expect(card.textContent).not.toContain("Blocked: error:");
  expect(card.textContent).toContain(`error: ${message}`);
});

function type(input: HTMLInputElement, text: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pickNewQuest(container: HTMLElement) {
  await act(async () => required(container, 'button[aria-label="Open command palette"]').click());
  const palette = required<HTMLDialogElement>(container, 'dialog[open][aria-label="Command palette"]');
  await type(required<HTMLInputElement>(palette, '[role="combobox"]'), "New quest");
  await act(async () => required(palette, '[role="option"]').click());
  return palette;
}

function expectFocusedBoard(container: HTMLElement) {
  expect(toggle(container, "Board")?.getAttribute("aria-pressed")).toBe("true");
  const prompt = required<HTMLInputElement>(container, promptSelector);
  expect(prompt.checkVisibility()).toBe(true);
  expect(document.activeElement).toBe(prompt);
  return prompt;
}

test("palette New quest closes and focuses the existing Board prompt without losing the draft", async () => {
  const { container } = await render(true);
  const prompt = required<HTMLInputElement>(container, promptSelector);
  await type(prompt, "Keep this draft");
  const palette = await pickNewQuest(container);
  expect(palette.open).toBe(false);
  expect(expectFocusedBoard(container)).toBe(prompt);
  expect(prompt.value).toBe("Keep this draft");
  expect(window.location.hash).toBe("#/quests?test=home");
});

test("palette New quest switches Sessions to Board and submits through the focused prompt", async () => {
  const { container, requests } = await render(true);
  await act(async () => toggle(container, "Sessions")?.click());
  expect(toggle(container, "Sessions")?.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector(promptSelector)).toBeNull();
  const palette = await pickNewQuest(container);
  const prompt = expectFocusedBoard(container);
  expect(palette.open).toBe(false);
  expect(window.location.hash).toBe("#/quests?test=home");
  await type(prompt, "Investigate the missing composer");
  const submit = required(container, 'button[type="submit"]');
  await act(async () => {
    submit.focus();
    submit.click();
  });
  expect(requests).toEqual([{ text: "Investigate the missing composer", source: "http" }]);
  expect(document.activeElement).toBe(submit);
});

async function goTo(tab: "quests" | "settings", id?: string) {
  await act(async () => {
    navigate(tab, id);
    window.dispatchEvent(new window.Event("hashchange"));
  });
}

test("the focus-prompt shortcut opens Board from Sessions, then normal navigation leaves focus alone", async () => {
  const { container } = await render(true);
  const sessions = toggle(container, "Sessions");
  await act(async () => {
    sessions?.click();
    sessions?.focus();
  });
  expect(container.querySelector(promptSelector)).toBeNull();
  await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true })));
  expectFocusedBoard(container);
  await goTo("settings");
  expect(container.querySelector(promptSelector)).toBeNull();
  await goTo("quests");
  expect(toggle(container, "Board")?.getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).not.toBe(required(container, promptSelector));
});

test("palette New quest navigates back from quest detail and keeps focus on the prompt", async () => {
  const { container } = await render(true);
  await goTo("quests", "existing");
  expect(container.querySelector(promptSelector)).toBeNull();
  const palette = await pickNewQuest(container);
  await act(async () => window.dispatchEvent(new window.Event("hashchange")));
  expect(window.location.hash).toBe("#/quests");
  expect(palette.open).toBe(false);
  expectFocusedBoard(container);
});

test("the terminated lane filter keeps stopped history searchable without showing successful quests", async () => {
  const stopped: Quest = {
    id: "stopped", repoId: null, title: "Stopped task", branch: null, slug: "stopped", stage: "work",
    activity: "idle", status: "terminated", lane: "terminated", needsHumanReason: null, worktree: null,
    pause: null, progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: 0, updatedAt: 0,
  };
  const { container } = await render(false, [stopped, { ...stopped, id: "finished", title: "Finished task", status: "done", lane: "done" }]);
  expect(container.querySelector('[data-nav-item="stopped"]')).not.toBeNull();
  expect(container.querySelector('[data-nav-item="finished"]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Lane"]')?.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((element) => element.querySelector("span:last-child")?.textContent === "Terminated");
  expect(option).toBeDefined();
  await act(async () => option?.click());
  expect(container.querySelector('[data-nav-item="stopped"]')).not.toBeNull();
  expect(container.querySelector('[data-nav-item="finished"]')).toBeNull();
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Search quests"]');
  if (!search) throw new Error("Missing quest search");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(search, "missing");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.textContent).toContain("No matching quests");
});
