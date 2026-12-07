import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useMemo, useRef, useState, type ReactNode } from "react";
import { PageFindScope } from "./PageFind";
import { ExpandableText } from "./ExpandableText";
import { Pager, usePaging } from "./Pager";
import { useKeymap } from "../use-keymap";
import { useFindReveal, usePageFindQuery } from "../page-find-state";
import { registerDismissLayer } from "../dismissal";
import { findInPage } from "../page-find";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type EntryView } from "../api";
import { FactsPanel } from "./FactsPanel";
import { ExtensionsPage } from "../pages/ExtensionsPage";
import { TranscriptSessionView } from "../TranscriptPanel";
import type { TranscriptSession } from "../api";
import { EventsTable } from "./EventsTable";
import { RegistryList } from "./RegistryList";
import { useFindDocuments } from "../page-find-index";
import * as pageFind from "../page-find";
import { markdownSearchText } from "../markdown-content";

const window = new Window({ url: "http://page-find.test/#/quests" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Document: window.Document, Node: window.Node, Text: window.Text,
  NodeFilter: window.NodeFilter, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLButtonElement: window.HTMLButtonElement, HTMLAnchorElement: window.HTMLAnchorElement,
  HTMLSelectElement: window.HTMLSelectElement, MutationObserver: window.MutationObserver,
  Event: window.Event, KeyboardEvent: window.KeyboardEvent, getComputedStyle: window.getComputedStyle.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  cleanup = () => undefined;
  window.localStorage.clear();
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

function QueryEcho() {
  return <output data-query-echo="">{usePageFindQuery()}</output>;
}

function ChangingIndex() {
  const root = useRef<HTMLDivElement>(null);
  const [version, setVersion] = useState(0);
  const documents = useMemo(() => [{ key: "old", text: "Unchanged history" }, { key: "tail", text: `Latest ${version}` }], [version]);
  useFindDocuments(root, documents, () => undefined);
  return <div ref={root}><button type="button" onClick={() => setVersion((value) => value + 1)}>Update tail</button></div>;
}

function NestedIndex({ name, children }: { name: string; children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const documents = useMemo(() => [{ key: "0", text: `${name} marker` }], [name]);
  useFindDocuments(root, documents, () => undefined);
  return <div ref={root}>
    <p data-find-document="0" data-page-find-indexed="" data-fixture={name}>{name} marker</p>
    {children}
  </div>;
}

test("nested data indexes own their ranges and preserve explicitly loaded native content", async () => {
  await render(<main id="main"><NestedIndex name="parent">
    <NestedIndex name="child" />
    <div data-page-find-native=""><p>Loaded nested delivery</p></div>
  </NestedIndex></main>);
  await key(document.body, "f", { metaKey: true });
  await search("marker");
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  expect(required('[data-fixture="parent"]').hasAttribute("data-page-find-current")).toBe(true);
  await key(required("[data-page-find] input"), "Enter");
  await act(async () => { await Bun.sleep(100); });
  expect(required('[data-fixture="child"]').hasAttribute("data-page-find-current")).toBe(true);
  await search("Loaded nested delivery");
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
});

test("live log index updates reuse normalized unchanged history", async () => {
  const normalize = spyOn(pageFind, "searchText");
  try {
    await render(<main id="main"><ChangingIndex /></main>);
    const original = normalize.mock.calls.length;
    await act(async () => { required<HTMLButtonElement>("#main button").click(); });
    expect(normalize.mock.calls.length - original).toBe(1);
    expect(normalize.mock.calls.at(-1)?.[0]).toBe("Latest 1");
    expect(normalize.mock.calls.filter(([text]) => text === "Unchanged history")).toHaveLength(1);
  } finally {
    normalize.mockRestore();
  }
});

test("indexed log search counts unmounted history and only reveals the selected result window", async () => {
  const marker = `matching ${"https://example.test/guide"} marker`;
  const session: TranscriptSession = {
    sessionId: "large", agent: "builder", title: "Large history", created: 1, cost: 0,
    entries: Array.from({ length: 700 }, (_, index) => ({
      kind: "tool", ts: index + 1, name: "shell", summary: `Tool ${index}`,
      input: `input ${index}`, output: index === 150 || index === 650 ? marker : `output ${index}`,
      status: "completed", truncated: false,
    })),
  };
  await render(<main id="main"><TranscriptSessionView session={session} /></main>);
  expect(document.querySelectorAll("[data-find-document]")).toHaveLength(0);
  await key(document.body, "f", { metaKey: true });
  await search(marker);
  for (let attempt = 0; attempt < 10 && !document.querySelector("[data-find-document='150:output']"); attempt++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  }
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  expect(document.querySelectorAll("time").length).toBeLessThan(60);
  expect(document.querySelector("[data-find-document='150:output']")?.textContent).toBe(marker);
  expect(document.querySelector("[data-find-document='150:output'] a")?.getAttribute("href")).toBe("https://example.test/guide");
  await key(required("[data-page-find] input"), "Enter");
  for (let attempt = 0; attempt < 10 && !document.querySelector("[data-find-document='650:output']"); attempt++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  }
  expect(required("[data-page-find] [role=status]").textContent).toBe("2 / 2");
  expect(document.querySelectorAll("time").length).toBeLessThan(60);
  expect(document.querySelector("[data-find-document='650:output']")?.textContent).toBe(marker);
  await key(required("[data-page-find]"), "k");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  expect(document.querySelector("[data-find-document='150:output']")?.hasAttribute("data-page-find-current")).toBe(true);
  await key(required("[data-page-find] input"), "Escape");
  await act(async () => { required("[data-find-document='150:summary']").closest("summary")?.click(); });
  expect(document.querySelector("[data-find-document='150:output']")).toBeNull();
  await key(document.body, "f", { metaKey: true });
  await search(marker);
  await act(async () => { await Bun.sleep(200); });
  expect(document.querySelector("[data-find-document='150:output']")?.textContent).toBe(marker);
});

test("find counts and highlights deferred assistant Markdown across formatting and blocked references", async () => {
  const phrase = "ready guide #33 today";
  const message = `${"Earlier assistant notes.\n".repeat(100)}\n**ready** [guide](https://example.test/secret) #33 *today*`;
  const session: TranscriptSession = {
    sessionId: "large-markdown", agent: "builder", title: "Large history", created: 1, cost: 0,
    entries: Array.from({ length: 2000 }, (_, index) => ({
      kind: "text", ts: index + 1, text: index === 40 || index === 1600 ? message : `Assistant ${index}`, truncated: false,
    })),
  };
  await render(<main id="main"><TranscriptSessionView session={session} /></main>);
  expect(document.querySelectorAll("[data-find-document]")).toHaveLength(0);
  await key(document.body, "f", { metaKey: true });
  await search(phrase);
  for (let attempt = 0; attempt < 15 && !document.querySelector("[data-find-document='40:text']"); attempt++) {
    await act(async () => { await Bun.sleep(80); });
  }
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  const first = required<HTMLElement>("[data-find-document='40:text']");
  for (let attempt = 0; attempt < 10 && !first.hasAttribute("data-page-find-current"); attempt++) {
    await act(async () => { await Bun.sleep(80); });
  }
  expect(first.querySelector("button[data-inline-link]")?.textContent).toBe("#33");
  expect(findInPage(first, phrase, true)[0]?.range?.toString()).toBe(phrase);
  expect(first.hasAttribute("data-page-find-current")).toBe(true);
  await key(required("[data-page-find] input"), "Enter");
  for (let attempt = 0; attempt < 15 && !document.querySelector("[data-find-document='1600:text']"); attempt++) {
    await act(async () => { await Bun.sleep(80); });
  }
  expect(required("[data-page-find] [role=status]").textContent).toBe("2 / 2");
  expect(document.querySelectorAll("time").length).toBeLessThan(60);
  expect(markdownSearchText(message)).not.toContain("example.test/secret");
});

test("indexed search opens a collapsed prompt and highlights its omitted middle without mounting history", async () => {
  const marker = "hidden prompt instructions";
  const session: TranscriptSession = {
    sessionId: "prompt-history", agent: "builder", title: "Prompt history", created: 1, cost: 0,
    entries: Array.from({ length: 700 }, (_, index) => index === 698
      ? { kind: "prompt", ts: index + 1, text: `${"a\n".repeat(50)}${marker}${"\nz".repeat(50)}`, truncated: false }
      : { kind: "reasoning", ts: index + 1, text: `Reasoning ${index}`, truncated: false }),
  };
  await render(<main id="main"><TranscriptSessionView session={session} active /></main>);
  const prompt = required<HTMLDetailsElement>("[data-transcript-entry='698'] details");
  expect(prompt.open).toBe(false);
  expect(prompt.querySelector("pre")).toBeNull();
  await key(document.body, "f", { metaKey: true });
  await search(marker);
  for (let attempt = 0; attempt < 10 && !document.querySelector("[data-find-document='698:text'][data-page-find-current]"); attempt++) {
    await act(async () => { await Bun.sleep(80); });
  }
  expect(prompt.open).toBe(true);
  const body = required<HTMLElement>("[data-find-document='698:text'][data-page-find-current]");
  expect(findInPage(body, marker, true)[0]?.range?.toString()).toBe(marker);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  expect(document.querySelectorAll("[data-transcript-entry]")).toHaveLength(25);
});

test("indexed event search reaches hidden rows without mounting the entire event table", async () => {
  const marker = "event #22 needle";
  const longDetail = `${"a\n".repeat(50)}${marker}${"\nz".repeat(50)}`;
  const events = Array.from({ length: 1500 }, (_, index) => ({
    id: String(index), kind: "stage", ts: index + 1,
    detail: index === 25 || index === 1200 ? longDetail : `Event ${index}`,
  }));
  await render(<main id="main"><EventsTable events={events} /></main>);
  expect(document.querySelectorAll("tbody tr")).toHaveLength(3);
  await key(document.body, "f", { metaKey: true });
  await search(marker);
  for (let attempt = 0; attempt < 10 && !document.querySelector("[data-find-document='25:detail']"); attempt++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  }
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  expect(document.querySelectorAll("tbody tr").length).toBeLessThan(30);
  await key(required("[data-page-find] input"), "Enter");
  for (let attempt = 0; attempt < 10 && !document.querySelector("[data-find-document='1200:detail']"); attempt++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  }
  expect(required("[data-page-find] [role=status]").textContent).toBe("2 / 2");
  const detail = required<HTMLElement>("[data-find-document='1200:detail']");
  expect(detail.textContent).toBe(longDetail);
  expect(findInPage(detail, marker, true)[0]?.range?.toString()).toBe(marker);
  expect(document.querySelectorAll("tbody tr").length).toBeLessThan(30);
  await key(required("[data-page-find] input"), "Escape");
  await act(async () => { required<HTMLElement>("#main summary").click(); });
  expect(document.querySelectorAll("tbody tr")).toHaveLength(3);
  await key(document.body, "f", { metaKey: true });
  await search(marker);
  await act(async () => { await Bun.sleep(200); });
  expect(document.querySelector("[data-find-document='25:detail']")?.textContent).toBe(longDetail);
  await key(required("[data-page-find] input"), "Escape");
  await act(async () => { const more = [...document.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Show more events")); expect(more?.nextElementSibling?.querySelector("tbody")).not.toBeNull(); more?.click(); });
  expect(document.querySelectorAll("tbody tr").length).toBeGreaterThan(40);
});

async function render(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = async (pageKey = "quests/one") => {
    await act(async () => root.render(
      <QueryClientProvider client={client}><Shortcuts><PageFindScope pageKey={pageKey}>{node}</PageFindScope></Shortcuts></QueryClientProvider>,
    ));
  };
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await draw();
  return { container, draw };
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

async function key(target: Element, value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options });
  await act(async () => { target.dispatchEvent(event); });
  return event;
}

async function search(text: string) {
  const input = required<HTMLInputElement>("[data-page-find] input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await Bun.sleep(100); });
  return input;
}

test("Cmd+F works inside inputs, reveals nested content, wraps matches and restores focus on Escape", async () => {
  await render(<main id="main"><input aria-label="Origin" /><p>Hidden model rates</p>
    <details><summary>More</summary><details><summary>Nested</summary><p>Hidden model rates</p></details></details>
  </main>);
  const origin = required<HTMLInputElement>("#main input");
  origin.focus();
  expect((await key(origin, "f", { metaKey: true })).defaultPrevented).toBe(true);
  const input = await search("hidden model");
  expect(document.activeElement).toBe(input);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  await key(input, "Enter", { isComposing: true });
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  await key(input, "Enter");
  expect(required("[data-page-find] [role=status]").textContent).toBe("2 / 2");
  expect(document.querySelectorAll("details[open]").length).toBe(2);
  await key(input, "Enter");
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 2");
  await key(input, "Enter", { shiftKey: true });
  expect(required("[data-page-find] [role=status]").textContent).toBe("2 / 2");
  await key(input, "f", { metaKey: true });
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
  await key(input, "Escape");
  expect(document.querySelector("[data-page-find]")).toBeNull();
  expect(document.activeElement).toBe(origin);
  expect(document.querySelector("[data-page-find-current]")).toBeNull();
});

test("find stays below the header and follows header resizing and scrolling", async () => {
  await render(<><header data-page-header="">Header</header><main id="main"><p>match</p></main></>);
  const header = required<HTMLElement>("[data-page-header]");
  let bottom = 88;
  Object.defineProperty(header, "getBoundingClientRect", { value: () => ({ bottom }) });
  await key(required("#main"), "f", { metaKey: true });
  const bar = required<HTMLElement>("[data-page-find]");
  expect(bar.style.top).toBe("100px");
  bottom = 124;
  await act(async () => { window.dispatchEvent(new window.Event("resize")); });
  expect(bar.style.top).toBe("136px");
  bottom = -10;
  await act(async () => { document.dispatchEvent(new Event("scroll")); });
  expect(bar.style.top).toBe("12px");
});

function HiddenContent() {
  const [open, setOpen] = useState(false);
  useFindReveal("unmounted config", () => setOpen(true), !open);
  return <>{open && <textarea readOnly value="unmounted config" />}
    <p id="full-value"><ExpandableText text={`${"visible line\n".repeat(99)}visible boundary`} /></p>
    <p id="preview-value"><ExpandableText text={`${"a\n".repeat(50)}hidden middle${"\nz".repeat(50)}`} /></p>
  </>;
}

const rowText = (text: string) => text;

function PagedContent() {
  const items = useMemo(() => Array.from({ length: 10_000 }, (_, i) => `Loaded row ${String(i + 1)}`), []);
  const paging = usePaging(items, "Find fixture", "", rowText);
  return <><ul ref={paging.findRef}>{paging.rows.map((text) => <li key={text} {...paging.findProps(text)}>{text}</li>)}</ul><Pager {...paging.pager} /></>;
}

test("search expands truncated and conditionally mounted content and searches all loaded pages without losing pagination", async () => {
  window.localStorage.setItem("arise.pageSize", "25");
  await render(<main id="main"><HiddenContent /><PagedContent /></main>);
  await act(async () => required<HTMLButtonElement>('[aria-label="Next page"]').click());
  expect(required("#main li").textContent).toBe("Loaded row 26");
  expect(required("#full-value").textContent).toContain("visible boundary");
  expect(document.querySelector("#full-value button")).toBeNull();
  expect(required("#preview-value").textContent).not.toContain("hidden middle");
  expect(required("#preview-value button").textContent).toBe("...");
  await key(required("#main"), "f", { ctrlKey: true });
  await search("visible boundary");
  expect(required("#full-value").hasAttribute("data-page-find-current")).toBe(true);
  await search("hidden middle");
  const value = required<HTMLElement>("#preview-value[data-page-find-current]");
  expect(findInPage(value, "hidden middle", true)[0]?.range?.toString()).toBe("hidden middle");
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  await search("unmounted config");
  expect(required<HTMLTextAreaElement>("#main textarea").value).toBe("unmounted config");
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  await search("Loaded row 9999");
  await act(async () => { await Bun.sleep(200); });
  expect(document.querySelectorAll("#main > ul > li").length).toBe(25);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  expect(required("#main > ul").textContent).toContain("Loaded row 9999");
  await search("Loaded row 1");
  await act(async () => { await Bun.sleep(200); });
  expect(document.querySelectorAll("#main > ul > li").length).toBe(25);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1112");
  await key(required("[data-page-find] input"), "Escape");
  expect(document.querySelectorAll("#main > ul > li").length).toBe(25);
  expect(required("#main li").textContent).toBe("Loaded row 26");
});

test("finding a compact skill on another page reveals the match without resetting the results scroller", async () => {
  window.localStorage.setItem("arise.pageSize", "25");
  const items: EntryView[] = Array.from({ length: 43 }, (_, index) => ({
    id: `skill-${String(index + 1)}`, enabled: true, source: "user", origin: null, path: "/skills/SKILL.md",
    problems: [], warnings: [], value: { description: index === 38 ? `${"clipped".repeat(100)}\nUnique skill needle` : "Description" },
  }));
  await render(<main id="main"><RegistryList title="Skills" noun="skill" items={items} loading={false}
    selected={null} compact describe={(entry) => String(entry.value["description"])} onSelect={() => undefined} onNew={() => undefined} /></main>);
  const scroller = required<HTMLElement>("#main .overflow-y-auto");
  const offsets: number[] = [];
  const reveal = spyOn(window.HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
    if (!this.querySelector('[data-nav-item="skill-39"]')) return;
    offsets.push(scroller.scrollTop);
    scroller.scrollTop = 400;
  });
  try {
    scroller.scrollTop = 200;
    await key(required("#main"), "f", { metaKey: true });
    await search("unique skill needle");
    await act(async () => { await Bun.sleep(150); });
    expect(required("#main .overflow-y-auto li [data-nav-item]").getAttribute("data-nav-item")).toBe("skill-26");
    expect(required('li[data-page-find-current] [aria-hidden="true"][data-page-find-expanded]').textContent).toContain("Unique skill needle");
    expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
    expect(required('[aria-label="Description for skill-39"]').getAttribute("aria-expanded")).toBe("false");
    expect(offsets[0]).toBe(200);
    expect(scroller.scrollTop).toBe(400);
  } finally {
    reveal.mockRestore();
  }
});

test("search scopes to the open dialog and Escape closes only the search layer", async () => {
  await render(<><main id="main"><p>same word</p></main>
    <dialog open style={{ display: "block" }}><input aria-label="Dialog input" /><p>same word</p></dialog><QueryEcho /></>);
  const dialog = required<HTMLElement>("dialog");
  let closed = 0;
  const unregister = registerDismissLayer({ element: () => dialog, trigger: () => null, close: () => { closed += 1; } });
  try {
    await key(required("dialog input"), "f", { ctrlKey: true });
    const input = await search("same word");
    expect(required("[data-query-echo]").textContent).toBe("same word");
    expect(findInPage(dialog, "same word").length).toBe(1);
    expect(required("[data-page-find]").parentElement).toBe(dialog);
    expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
    await key(input, "Escape");
    expect(document.querySelector("[data-page-find]")).toBeNull();
    expect(closed).toBe(0);
    expect(dialog.hasAttribute("open")).toBe(true);
  } finally {
    unregister();
  }
});

test("search updates with page mutations, reports no matches and resets on route changes", async () => {
  const { draw } = await render(<main id="main"><p>initial</p></main>);
  await key(required("#main"), "f", { ctrlKey: true });
  await search("dynamic");
  expect(required("[data-page-find] [role=status]").textContent).toBe("0 / 0");
  const paragraph = document.createElement("p");
  paragraph.textContent = "dynamic";
  await act(async () => { required("#main").append(paragraph); });
  await act(async () => { await Bun.sleep(100); });
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  await act(async () => required<HTMLButtonElement>('[aria-label="Next match"]').click());
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  await draw("agents/two");
  expect(document.querySelector("[data-page-find]")).toBeNull();
  expect(document.querySelector("[data-page-find-current]")).toBeNull();
});

test("j and k repeat through find results without hijacking query typing, composition or modified keys", async () => {
  await render(<main id="main"><p>result one</p><p>result two</p><p>result three</p></main>);
  await key(required("#main"), "f", { metaKey: true });
  const input = await search("result");
  expect((await key(input, "j")).defaultPrevented).toBe(false);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 3");
  await key(input, "Enter");
  const bar = required<HTMLElement>("[data-page-find]");
  expect(document.activeElement).toBe(bar);
  expect(required("[data-page-find] [role=status]").textContent).toBe("2 / 3");
  for (const repeat of [false, true, true, true]) await key(bar, "j", { repeat });
  expect(required("[data-page-find] [role=status]").textContent).toBe("3 / 3");
  for (const repeat of [false, true]) await key(bar, "k", { repeat });
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 3");
  expect((await key(bar, "j", { isComposing: true })).defaultPrevented).toBe(false);
  expect((await key(bar, "j", { metaKey: true })).defaultPrevented).toBe(false);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 3");
  await key(bar, "h");
  expect(document.activeElement).toBe(input);
  await key(input, "c", { ctrlKey: true });
  expect(document.querySelector("[data-page-find]")).toBeNull();
});

test("holding j and k repeatedly advances page lists while input typing remains untouched", async () => {
  await render(<main id="main"><input />{["one", "two", "three", "four"].map((id) =>
    <button key={id} type="button" data-nav-item={id}>{id}</button>
  )}</main>);
  for (const item of document.querySelectorAll("[data-nav-item]")) {
    Object.defineProperty(item, "getClientRects", { value: () => [new window.DOMRect(0, 0, 100, 20)] });
  }
  const first = required<HTMLButtonElement>("[data-nav-item=one]");
  first.focus();
  for (const repeat of [false, true, true]) await key(document.activeElement ?? first, "j", { repeat });
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("four");
  for (const repeat of [false, true]) await key(document.activeElement ?? first, "k", { repeat });
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("two");
  const input = required<HTMLInputElement>("#main input");
  input.focus();
  expect((await key(input, "j", { repeat: true })).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(input);
});

test("closing a searched dialog tears down search and its reveal state", async () => {
  await render(<><main id="main" /><dialog open style={{ display: "block" }}><p>value</p></dialog></>);
  const dialog = required<HTMLElement>("dialog");
  await key(dialog, "f", { metaKey: true });
  await search("value");
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 1");
  await act(async () => { dialog.removeAttribute("open"); await Bun.sleep(10); });
  expect(document.querySelector("[data-page-find]")).toBeNull();
  expect(document.querySelector("[data-page-find-current]")).toBeNull();
});

test("find reveals loaded facts, pack settings and integration settings without making mutations", async () => {
  const methods: string[] = [];
  setHttpClient(createApiClient("http://page-find.test", async (request, init) => {
    methods.push(init?.method ?? "GET");
    const path = new URL(String(request)).pathname;
    if (path === "/api/packs") return Response.json({ packs: [{
      id: "fixture-pack", version: "1", status: "active", tier: "builtin", enabled: true, description: "",
      config: { marker: "package config needle" }, configSchema: null, provides: {}, requires: { env: [], integrations: [] }, problems: [], warnings: [],
      permissions: { network: [], workspace: "none", repo: false, secrets: [] },
    }] });
    if (path === "/api/integrations") return Response.json({ items: [{
      id: "fixture-integration", status: "active", enabled: true, running: false, runtimeError: null, description: "",
      rawConfig: { marker: "integration config needle" }, requiredEnv: [], missingEnv: [], problems: [],
      steps: [], probes: [], events: [], webhooks: [], pack: null, enabledBy: "module", conflicts: [], dependents: [],
    }] });
    return Response.json({ items: [] });
  }));
  await render(<main id="main"><FactsPanel questId="fixture" facts={{ marker: "facts config needle" }} /><ExtensionsPage route={{ tab: "extensions", id: null }} /></main>);
  await act(async () => { await Bun.sleep(30); });
  expect(document.querySelectorAll("#main textarea").length).toBe(0);
  await key(required("#main"), "f", { metaKey: true });
  await search("config needle");
  expect(document.querySelectorAll("#main textarea").length).toBe(3);
  expect(required("[data-page-find] [role=status]").textContent).toBe("1 / 3");
  expect(required<HTMLTextAreaElement>('[aria-label="Quest facts as JSON"]').value).toContain("facts config needle");
  expect(required<HTMLTextAreaElement>('[aria-label="fixture-pack config"]').value).toContain("package config needle");
  expect(required<HTMLTextAreaElement>('[aria-label="fixture-integration config"]').value).toContain("integration config needle");
  expect(methods.length).toBeGreaterThan(0);
  expect(methods.every((method) => method === "GET")).toBe(true);
});
