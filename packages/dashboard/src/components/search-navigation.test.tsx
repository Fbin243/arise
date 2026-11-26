import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { Dropdown } from "./Dropdown";
import { CommandPalette } from "./CommandPalette";
import { FilterBar } from "./FilterBar";
import { RegistryList } from "./RegistryList";
import { AccountsPanel } from "../AccountsPanel";
import { useShortcuts } from "../use-shortcuts";
import { ModelSelect } from "./ModelSelect";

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
Object.defineProperty(window.HTMLElement.prototype, "getClientRects", { value: () => [new window.DOMRect(0, 0, 100, 20)] });
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  cleanup = () => undefined;
});
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function Shortcuts({ children }: { children: ReactNode }) {
  useShortcuts({ onHelp: () => undefined, onCloseHelp: () => undefined, onPalette: () => undefined, onModels: () => undefined });
  return children;
}

async function render(node: ReactNode) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setHttpClient(createApiClient("http://search.test", async (input) => {
    const path = new URL(String(input)).pathname;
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

test("palette Enter focuses results before selection, j/k move, h edits and l selects exactly once", async () => {
  const picks: string[] = [];
  let closed = 0;
  const container = await render(<CommandPalette onClose={() => { closed += 1; }} onPick={(entry) => picks.push(entry.key)} />);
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
