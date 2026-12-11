import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import type { Quest } from "../api";
import { QuestsPage } from "../pages/QuestsPage";
import { Dropdown } from "./Dropdown";
import { SuggestedInput } from "./SuggestedInput";
import { CommandPalette } from "./CommandPalette";
import { FilterBar } from "./FilterBar";
import { RegistryList } from "./RegistryList";
import { AccountsPanel } from "../AccountsPanel";
import { useKeymap } from "../use-keymap";
import { ModelSelect } from "./ModelSelect";
import { SessionList } from "../pages/SessionsPage";
import type { PaletteTarget } from "../palette";
import { ScopeProvider } from "../scope";

const window = new Window({ url: "http://search.test/#/agents" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Document: window.Document, Node: window.Node, Element: window.Element,
  HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
  HTMLAnchorElement: window.HTMLAnchorElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLSelectElement: window.HTMLSelectElement, MutationObserver: window.MutationObserver,
  Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
let originalClientRects: PropertyDescriptor | undefined;
beforeEach(() => {
  originalClientRects = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "getClientRects");
  Object.defineProperty(window.HTMLElement.prototype, "getClientRects", {
    configurable: true,
    value: () => [new window.DOMRect(0, 0, 100, 20)],
  });
});
afterEach(async () => {
  try {
    await act(async () => cleanup());
  } finally {
    cleanup = () => undefined;
    if (originalClientRects) Object.defineProperty(window.HTMLElement.prototype, "getClientRects", originalClientRects);
    else Reflect.deleteProperty(window.HTMLElement.prototype, "getClientRects");
  }
});
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function Shortcuts({ children }: { children: ReactNode }) {
  useKeymap({ onHelp: () => undefined, onCloseHelp: () => undefined, onPalette: () => undefined, onModels: () => undefined, onNewQuest: () => undefined });
  return children;
}

async function render(node: ReactNode, quests?: Promise<Quest[]>, requests?: string[]) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setHttpClient(createApiClient("http://search.test", async (input) => {
    const path = new URL(String(input)).pathname;
    requests?.push(path);
    if (path === "/api/quests") return Response.json(await quests ?? []);
    if (path === "/api/providers") return Response.json([
      { id: "openai", name: "OpenAI", connected: false, methods: [] },
      { id: "anthropic", name: "Anthropic", connected: false, methods: [] },
    ]);
    if (path === "/api/models") return Response.json({ available: Array.from({ length: 10 }, (_, i) => ({ ref: `openai/model-${i}` })) });
    return Response.json(path.includes("/registry/") ? { items: [] } : []);
  }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}><Shortcuts>{node}</Shortcuts></QueryClientProvider>));
  await act(async () => { await Bun.sleep(20); });
  return container;
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

async function key(target: Element, value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options });
  await act(async () => { target.dispatchEvent(event); });
  return event;
}

async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("dropdown shows a placeholder, skips disabled options and stays open while toggling several values", async () => {
  const picked: string[] = [];
  const options = [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta", disabled: true }, { value: "c", label: "Gamma" }];
  const container = await render(<>
    <Dropdown label="Single" value="" placeholder="Pick one" options={options} onChange={(value) => picked.push(value)} />
    <Dropdown label="Multi" value="" chosen={["a", "c"]} options={options} onChange={(value) => picked.push(value)} />
    <Dropdown label="Off" value="" disabled options={options} onChange={(value) => picked.push(value)} />
  </>);
  const single = required<HTMLButtonElement>(container, '[aria-label="Single"]');
  const multi = required<HTMLButtonElement>(container, '[aria-label="Multi"]');
  expect(single.textContent).toBe("Pick one");
  expect(multi.textContent).toBe("Alpha, Gamma");
  expect(required<HTMLButtonElement>(container, '[aria-label="Off"]').disabled).toBe(true);
  await act(async () => single.click());
  const beta = required<HTMLElement>(container, '[role=option][aria-disabled="true"]');
  await act(async () => beta.click());
  expect(picked).toEqual([]);
  expect(single.getAttribute("aria-expanded")).toBe("true");
  await key(single, "Escape");
  await act(async () => multi.click());
  const list = required<HTMLElement>(container, "[role=listbox][aria-multiselectable=true]");
  expect([...list.querySelectorAll("[aria-selected=true]")].map((item) => item.textContent)).toEqual(["✓Alpha", "✓Gamma"]);
  await act(async () => required<HTMLElement>(list, "[role=option]").click());
  expect(picked).toEqual(["a"]);
  expect(multi.getAttribute("aria-expanded")).toBe("true");
});

test("suggestions use the shared dropdown without restricting custom text", async () => {
  const values: string[] = [];
  const container = await render(<SuggestedInput label="Region"
    input={{ value: "", required: true }} options={[{ value: "eu", label: "Europe" }]}
    onChange={(value) => values.push(value)} />);
  expect(container.querySelector("datalist, select")).toBeNull();
  const input = required<HTMLInputElement>(container, "input");
  expect(input.required).toBe(true);
  await type(input, "custom");
  expect(values).toEqual(["custom"]);
  await act(async () => required<HTMLButtonElement>(container, '[aria-label="Region suggestions"]').click());
  await act(async () => required<HTMLElement>(container, "[role=option]").click());
  expect(values).toEqual(["custom", "eu"]);
});

test("searchable dropdown Enter exits edit mode, hjkl navigates filtered results and never hijacks input", async () => {
  const picked: string[] = [];
  const options = Array.from({ length: 10 }, (_, i) => ({ value: String(i), label: `Model ${String(i)}` }));
  const container = await render(<Dropdown label="Model" value="0" options={options} onChange={(value) => picked.push(value)} />);
  const trigger = required<HTMLButtonElement>(container, "button");
  await act(async () => trigger.click());
  const input = required<HTMLInputElement>(container, "input");
  const list = required<HTMLElement>(container, "[role=listbox]");
  await type(input, "Model");
  for (const value of "hjkl") expect((await key(input, value)).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
  expect(picked).toEqual([]);
  await key(input, "Enter");
  expect(document.activeElement).toBe(list);
  expect(picked).toEqual([]);
  await key(list, "j");
  expect(list.getAttribute("aria-activedescendant")).toEndWith("-1");
  await key(list, "k");
  expect(list.getAttribute("aria-activedescendant")).toEndWith("-0");
  await key(list, "h");
  expect(document.activeElement).toBe(input);
  await type(input, "Model 9");
  await key(input, "Enter");
  await key(list, "M");
  await key(list, "j");
  await key(list, "l");
  expect(picked).toEqual(["9"]);
  expect(document.activeElement).toBe(trigger);
  await act(async () => trigger.click());
  const reopenedInput = required<HTMLInputElement>(container, "input");
  const reopenedList = required<HTMLElement>(container, "[role=listbox]");
  expect(reopenedInput.value).toBe("");
  expect(document.activeElement).toBe(reopenedInput);
  await type(reopenedInput, "missing");
  await key(reopenedInput, "Enter", { isComposing: true });
  expect(document.activeElement).toBe(reopenedInput);
  await key(reopenedInput, "Enter");
  await key(reopenedList, "l");
  expect(picked).toEqual(["9"]);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  await key(reopenedList, "h");
  await key(document.activeElement ?? trigger, "Escape");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

test("ten thousand dropdown options stay bounded and expose logical keyboard positions", async () => {
  const picked: string[] = [];
  const options = Array.from({ length: 10_000 }, (_, index) => ({ value: String(index), label: `Choice ${index}`, group: `Models ${index % 20}` }));
  const container = await render(<Dropdown label="Large models" value="0" options={options} onChange={(value) => picked.push(value)} />);
  await act(async () => required<HTMLButtonElement>(container, "button").click());
  const input = required<HTMLInputElement>(container, "input");
  const list = required<HTMLElement>(container, "[role=listbox]");
  expect(list.querySelectorAll("[role=option]").length).toBeLessThanOrEqual(60);
  await key(input, "Enter");
  await key(list, "End");
  const last = document.getElementById(list.getAttribute("aria-activedescendant") ?? "");
  expect(last?.textContent).toContain("Choice 9999");
  expect(last?.getAttribute("aria-posinset")).toBe("10000");
  expect(last?.getAttribute("aria-setsize")).toBe("10000");
  expect(list.querySelectorAll("[role=option]").length).toBeLessThanOrEqual(60);
  await key(list, "Home");
  expect(list.getAttribute("aria-activedescendant")).toEndWith("-0");
  await key(list, "h");
  await type(input, "Choice 9999");
  expect(list.querySelectorAll("[role=option]").length).toBe(1);
  await key(input, "Enter");
  await key(list, "l");
  expect(picked).toEqual(["9999"]);
});

test("session search debounces requests, preserves composition and aborts obsolete reads", async () => {
  const container = await render(<SessionList />);
  const calls: { query: string; signal: AbortSignal | null | undefined }[] = [];
  setHttpClient(createApiClient("http://search.test", async (input, init) => {
    const url = new URL(String(input));
    calls.push({ query: url.searchParams.get("q") ?? "", signal: init?.signal });
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      if (url.searchParams.get("q") === "final") resolve(Response.json([]));
    });
  }));
  const input = required<HTMLInputElement>(container, 'input[aria-label="Search sessions"]');
  await type(input, "f");
  await type(input, "fi");
  expect(input.value).toBe("fi");
  expect(calls).toHaveLength(0);
  await act(async () => { await Bun.sleep(210); });
  expect(calls.map((call) => call.query)).toEqual(["fi"]);
  await act(async () => { input.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
  await type(input, "final");
  await act(async () => { await Bun.sleep(210); });
  expect(calls).toHaveLength(1);
  await act(async () => { input.dispatchEvent(new Event("compositionend", { bubbles: true })); });
  await act(async () => { await Bun.sleep(210); });
  await act(async () => { await Bun.sleep(20); });
  expect(calls.map((call) => call.query)).toEqual(["fi", "final"]);
  expect(calls[0]?.signal?.aborted).toBe(true);
  expect(input.value).toBe("final");
});

test("session viewers load only on demand and reuse the conditional transcript reader", async () => {
  const container = await render(<SessionList />);
  const transcriptCalls: string[] = [];
  setHttpClient(createApiClient("http://search.test", async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.includes("/transcript")) {
      transcriptCalls.push(new Headers(init?.headers).get("If-None-Match") ?? "");
      return Response.json({ sessions: [{ sessionId: "session", agent: "builder", title: "History", created: 1, cost: 0, entries: [] }],
        sessionIds: ["session"] }, { headers: { ETag: '"history"' } });
    }
    return Response.json([{ sessionId: "session", questId: "quest", questTitle: "Fixture session",
      pipeline: "work", step: "build", bot: "builder", model: "provider/model", runs: 1, tokens: 2,
      usd: 0, firstAt: 1, lastAt: 2 }]);
  }));
  await type(required<HTMLInputElement>(container, "input"), "fixture");
  await act(async () => { await Bun.sleep(210); });
  await act(async () => { await Bun.sleep(20); });
  expect(transcriptCalls).toEqual([]);
  await act(async () => required<HTMLButtonElement>(container, '[data-nav-item="session"]').click());
  await act(async () => { await Bun.sleep(20); });
  expect(transcriptCalls).toEqual([""]);
  expect(container.querySelector('[aria-label="Transcript viewer"]')?.textContent).toContain("Fixture session");
  expect(container.textContent).toContain("History");
  await act(async () => required<HTMLButtonElement>(container, '[aria-label="Close transcript"]').click());
  expect(container.querySelector('[aria-label="Transcript viewer"]')).toBeNull();
});

test("hjkl enters a cold kanban from the sidebar and always frames the focused card", async () => {
  window.localStorage.removeItem("arise.preview");
  window.location.hash = "#/quests";
  const quest: Quest = {
    id: "quest-a", repoId: "r", title: "First task", branch: null, slug: "test",
    stage: "planning", activity: "active", status: "running", lane: "working",
    needsHumanReason: null, worktree: null, pause: null, progress: [], labels: {}, facts: {},
    plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
  };
  const loaded = Promise.withResolvers<Quest[]>();
  const container = await render(
    <>
      <nav aria-label="Main"><a href="#/quests" aria-current="page">Quests</a></nav>
      <main id="main" data-nav-page="quests" tabIndex={-1}>
        <QuestsPage route={{ tab: "quests", id: null }} />
      </main>
    </>,
    loaded.promise,
  );
  const link = required<HTMLAnchorElement>(container, "nav a");
  link.focus();
  await key(link, "l");
  expect(document.activeElement).toBe(link);
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  await act(async () => loaded.resolve([quest, { ...quest, id: "quest-b" }]));
  await act(async () => { await Bun.sleep(30); });
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("quest-a");
  expect(document.activeElement?.hasAttribute("data-keyboard-focus")).toBe(true);
  await key(document.activeElement ?? link, "j", { repeat: true });
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("quest-b");
  expect(document.querySelectorAll("[data-keyboard-focus]")).toHaveLength(1);
  await key(document.activeElement ?? link, "k", { repeat: true });
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("quest-a");
  await key(document.activeElement ?? link, "h", { repeat: true });
  expect(document.activeElement).toBe(link);
  expect(link.hasAttribute("data-keyboard-focus")).toBe(true);
  expect(window.location.hash).toBe("#/quests");
});

test("small dropdown supports j/k selection, h close and l commit while modified keys remain untouched", async () => {
  const picked: string[] = [];
  const container = await render(<Dropdown label="State" value="one" options={[
    { value: "one", label: "One" }, { value: "two", label: "Two" },
  ]} onChange={(value) => picked.push(value)} />);
  const trigger = required<HTMLButtonElement>(container, "button");
  await key(trigger, "Enter");
  expect((await key(trigger, "j", { metaKey: true })).defaultPrevented).toBe(false);
  await key(trigger, "j");
  await key(trigger, "l");
  expect(picked).toEqual(["two"]);
  await key(trigger, "Enter");
  await key(trigger, "h");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
});

const paletteQuest: Quest = {
  id: "a7166571-5634-4bb3-ae36-950dee20ba30", repoId: "first", title: "Review updates", branch: null, slug: "review",
  stage: "planning", activity: "active", status: "running", lane: "working",
  needsHumanReason: null, worktree: null, pause: null, progress: [], labels: {}, facts: {},
  plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
};

test("palette resolves only scoped full quest IDs without fetching on input", async () => {
  const outside = { ...paletteQuest, id: "d6ac9817-90ca-4764-bb21-025e0d3e4c77", repoId: "second" };
  const requests: string[] = [];
  const previous = window.localStorage.getItem("arise.scope");
  window.localStorage.setItem("arise.scope", JSON.stringify({ scope: "project", repo: paletteQuest.repoId }));
  try {
    const container = await render(<ScopeProvider><CommandPalette onClose={() => undefined} onPick={() => undefined} /></ScopeProvider>,
      Promise.resolve([paletteQuest, outside]), requests);
    const input = required<HTMLInputElement>(container, "input");
    const results = required<HTMLElement>(container, "[role=listbox]");
    const requestCount = requests.length;
    expect(requests).toContain("/api/quests");
    await type(input, ` ${paletteQuest.id} `);
    expect(results.querySelectorAll("[role=option]")).toHaveLength(1);
    const option = required<HTMLElement>(results, "[role=option]");
    expect(option.textContent).toContain(paletteQuest.title);
    expect(option.textContent).toContain("Quest planning running");
    expect(input.placeholder).toContain("full quest IDs");
    const fullId = [...option.querySelectorAll("span")].find((span) => span.textContent === paletteQuest.id);
    expect(fullId?.classList.contains("wrap-anywhere")).toBe(true);
    expect(fullId?.classList.contains("text-muted")).toBe(true);
    expect(requests).toHaveLength(requestCount);
    for (const query of [outside.id, "371af2ce-2027-4daf-8257-83d30587d1dc", paletteQuest.id.slice(0, 8)]) {
      await type(input, query);
      expect(results.querySelectorAll("[role=option]")).toHaveLength(0);
      expect(requests).toHaveLength(requestCount);
    }
  } finally {
    if (previous === null) window.localStorage.removeItem("arise.scope");
    else window.localStorage.setItem("arise.scope", previous);
  }
});

test("palette Enter focuses results before selection, j/k move, h edits and l selects exactly once", async () => {
  const picks: PaletteTarget[] = [];
  let closed = 0;
  const container = await render(<CommandPalette onClose={() => { closed += 1; }} onPick={(entry) => picks.push(entry.target)} />,
    Promise.resolve([paletteQuest]));
  const input = required<HTMLInputElement>(container, "input");
  const results = required<HTMLElement>(container, "[role=listbox]");
  for (const value of "hjkl") expect((await key(input, value)).defaultPrevented).toBe(false);
  await key(input, "Enter", { isComposing: true });
  expect(document.activeElement).toBe(input);
  await key(input, "Enter");
  expect(document.activeElement).toBe(results);
  expect(picks).toEqual([]);
  await key(results, "j");
  expect(results.getAttribute("aria-activedescendant")).toBe("palette-1");
  await key(results, "k");
  expect(results.getAttribute("aria-activedescendant")).toBe("palette-0");
  await key(results, "h");
  expect(document.activeElement).toBe(input);
  await key(input, "Enter");
  await key(results, "l");
  expect(picks).toHaveLength(1);
  expect(closed).toBe(1);
  await type(input, paletteQuest.id);
  expect(required(results, '[aria-selected="true"]').textContent).toContain(paletteQuest.title);
  await key(input, "Enter");
  expect(document.activeElement).toBe(results);
  expect(picks).toHaveLength(1);
  expect(closed).toBe(1);
  await key(results, "Enter");
  expect(picks).toHaveLength(2);
  expect(picks[1]).toEqual({ kind: "tab", tab: "quests", id: paletteQuest.id });
  expect(closed).toBe(2);
});

function PageSearch() {
  const [query, setQuery] = useState("");
  return <main id="main" tabIndex={-1}>
    <FilterBar label="Search rows" query={query} onQuery={setQuery} shown={2} total={2} />
    {["one", "two"].map((id) => <button type="button" key={id} data-nav-item={id}>{id}</button>)}
  </main>;
}

test("page search hands focus to rows and existing j/k navigation resumes without stealing literal text", async () => {
  const container = await render(<PageSearch />);
  const input = required<HTMLInputElement>(container, "input");
  await type(input, "hjkl");
  for (const value of "hjkl") expect((await key(input, value)).defaultPrevented).toBe(false);
  expect(input.value).toBe("hjkl");
  await key(input, "Enter");
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("one");
  await key(document.activeElement ?? input, "j");
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("two");
  await key(document.activeElement ?? input, "k");
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("one");
});

test("registry search focuses its own result rather than another list and Enter does not preview or submit", async () => {
  const selected: string[] = [];
  const container = await render(<main id="main"><button type="button" data-nav-item="other">Other</button>
    <RegistryList title="Agents" noun="agent" items={[{ id: "first", enabled: true, source: "user", problems: [],
      origin: null, path: "", value: {}, warnings: [] }]}
      loading={false} selected={null} onSelect={(id) => selected.push(id)} onNew={() => undefined} />
  </main>);
  const input = required<HTMLInputElement>(container, "input");
  await act(async () => input.focus());
  await key(input, "Enter");
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("first");
  expect(selected).toEqual([]);
});

test("provider browsing exposes keyboard rows after Enter from the search field", async () => {
  const container = await render(<AccountsPanel onClose={() => undefined} />);
  const browse = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Browse providers"));
  await act(async () => browse?.click());
  const input = required<HTMLInputElement>(container, 'input[type="search"]');
  await act(async () => input.focus());
  await key(input, "Enter");
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("openai");
  await key(document.activeElement ?? input, "j");
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("anthropic");
});

test("model search uses the same edit-to-results handoff and displays OpenAI groups", async () => {
  const picked: unknown[] = [];
  const container = await render(<ModelSelect label="Model" value="openai/model-0" onChange={(value) => picked.push(value)} />);
  const trigger = required<HTMLButtonElement>(container, "button");
  await key(trigger, "l");
  const input = required<HTMLInputElement>(container, "input");
  await type(input, "model-9");
  await key(input, "Enter");
  expect(picked).toEqual([]);
  const list = required<HTMLElement>(container, "[role=listbox]");
  expect(document.activeElement).toBe(list);
  expect(list.textContent).toContain("OpenAI");
  await key(list, "l");
  expect(picked).toEqual(["openai/model-9"]);
});

test("search with no visible rows leaves edit mode safely without focusing unrelated page content", async () => {
  const container = await render(<main id="main"><button type="button" data-nav-item="unrelated">Other</button>
    <RegistryList title="Agents" noun="agent" items={[]} loading={false} selected={null}
      onSelect={() => undefined} onNew={() => undefined} />
  </main>);
  const input = required<HTMLInputElement>(container, "input");
  await act(async () => input.focus());
  await key(input, "Enter");
  expect(document.activeElement).not.toBe(input);
  expect(document.activeElement?.getAttribute("data-nav-item")).not.toBe("unrelated");
});

test("queued opening scroll does not dismiss a searchable dropdown, but scrolling its anchor still closes it", async () => {
  const container = await render(<Dropdown label="Density" value="0"
    options={Array.from({ length: 20 }, (_, i) => ({ value: String(i), label: `Mode ${i}` }))}
    onChange={() => undefined} />);
  const trigger = required<HTMLButtonElement>(container, "button");
  let top = 200;
  Object.defineProperty(trigger, "getBoundingClientRect", { value: () => new window.DOMRect(20, top, 100, 30) });
  await act(async () => trigger.click());
  const input = required<HTMLInputElement>(container, "input");
  const list = required<HTMLElement>(container, "[role=listbox]");
  const focusOptions: (FocusOptions | undefined)[] = [];
  const focus = list.focus.bind(list);
  Object.defineProperty(list, "focus", { value: (options?: FocusOptions) => { focusOptions.push(options); focus(options); } });
  await act(async () => { document.dispatchEvent(new Event("scroll")); });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(input);
  await type(input, "Mode 1");
  await key(input, "Enter");
  expect(focusOptions).toEqual([{ preventScroll: true }]);
  expect(document.activeElement).toBe(list);
  await key(list, "j");
  expect(list.getAttribute("aria-activedescendant")).toEndWith("-10");
  await key(list, "k");
  expect(list.getAttribute("aria-activedescendant")).toEndWith("-1");
  await key(list, "h");
  expect(document.activeElement).toBe(input);
  await act(async () => { top -= 30; document.dispatchEvent(new Event("scroll")); });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});
