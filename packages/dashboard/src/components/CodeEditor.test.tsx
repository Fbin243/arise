import { afterAll, afterEach, expect, test } from "bun:test";
import { EditorView } from "@codemirror/view";
import { Window } from "happy-dom";
import { act, useRef, useState, type ReactNode } from "react";
import { documentChange, languageSupport } from "../code-editor-setup";
import { CodeEditor, codeEditorSupported, type CodeEditorProps } from "./CodeEditor";

const window = new Window({ url: "http://code-editor.test" });
const browser = {
  window, document: window.document, navigator: window.navigator, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  Event: window.Event, KeyboardEvent: window.KeyboardEvent, MutationObserver: window.MutationObserver, ResizeObserver: window.ResizeObserver,
  requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries(browser)) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
const container = document.createElement("div");
document.body.append(container);
let cleanup = () => undefined;

afterEach(async () => {
  await act(async () => cleanup());
});

afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(node: ReactNode) {
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
  };
  await act(async () => root.render(node));
  await act(async () => {
    await Bun.sleep(20);
  });
}

function editorView(): EditorView {
  const dom = container.querySelector<HTMLElement>(".cm-editor");
  if (dom === null) throw new Error("missing code editor");
  const view = EditorView.findFromDOM(dom);
  if (view === null) throw new Error("missing editor view");
  return view;
}

function content(): HTMLElement {
  const node = container.querySelector<HTMLElement>(".cm-content");
  if (node === null) throw new Error("missing editor content");
  return node;
}

function Controlled({ initial, seen, ...props }: Omit<CodeEditorProps, "value" | "onChange"> & { initial: string; seen: string[] }) {
  const [value, setValue] = useState(initial);
  const focus = useRef<HTMLElement>(null);
  return (
    <>
      <button type="button" onClick={() => setValue("name: replaced\n")}>Replace</button>
      <button type="button" onClick={() => focus.current?.focus()}>Focus</button>
      <CodeEditor {...props} focusRef={focus} value={value} onChange={(next) => { seen.push(next); setValue(next); }} />
    </>
  );
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((node) => node.textContent === label);
  if (found === undefined) throw new Error(`missing ${label}`);
  return found;
}

test("documentChange keeps the shared prefix and suffix of the document", () => {
  expect(documentChange("same", "same")).toBeNull();
  expect(documentChange("name: a\nmodel: b\n", "name: abc\nmodel: b\n")).toEqual({ from: 7, to: 7, insert: "bc" });
  expect(documentChange("abc", "")).toEqual({ from: 0, to: 3, insert: "" });
  expect(documentChange("aaa", "aa")).toEqual({ from: 2, to: 3, insert: "" });
});

test("languageSupport caches one loader per language and plain text needs none", async () => {
  expect(languageSupport("yaml")).toBe(languageSupport("yaml"));
  expect(await languageSupport("text")).toEqual([]);
  expect(await languageSupport("json")).toBeTruthy();
  expect(await languageSupport("markdown")).toBeTruthy();
});

test("renders CodeMirror with a labelled textbox and highlighted YAML", async () => {
  expect(codeEditorSupported()).toBe(true);
  const seen: string[] = [];
  await render(<Controlled initial={"name: demo # note\n"} seen={seen} language="yaml" ariaLabel="Config YAML" id="config-yaml" />);
  expect(container.querySelector("textarea")).toBeNull();
  expect(content().getAttribute("aria-label")).toBe("Config YAML");
  expect(content().getAttribute("role")).toBe("textbox");
  expect(content().id).toBe("config-yaml");
  expect(content().textContent).toContain("name: demo");
  expect(container.querySelector("[data-code-editor='yaml']")).not.toBeNull();
  expect(container.querySelectorAll(".cm-line span").length).toBeGreaterThan(0);
});

test("reports edits and follows external value changes without echoing them", async () => {
  const seen: string[] = [];
  await render(<Controlled initial={"a: 1\n"} seen={seen} language="json" ariaLabel="Payload" />);
  const view = editorView();
  await act(async () => view.dispatch({ changes: { from: 4, insert: "2" } }));
  expect(seen).toEqual(["a: 12\n"]);
  expect(view.state.doc.toString()).toBe("a: 12\n");
  await act(async () => button("Replace").click());
  expect(view.state.doc.toString()).toBe("name: replaced\n");
  expect(seen).toEqual(["a: 12\n"]);
});

test("focusRef points at the editable content", async () => {
  await render(<Controlled initial="x" seen={[]} language="text" ariaLabel="Text" />);
  await act(async () => button("Focus").click());
  expect(document.activeElement).toBe(content());
});

test("read-only and disabled editors refuse edits", async () => {
  await render(<CodeEditor value="a" onChange={() => undefined} language="text" ariaLabel="Locked" readOnly />);
  expect(editorView().state.readOnly).toBe(true);
  expect(content().getAttribute("contenteditable")).toBe("true");
  await act(async () => cleanup());
  await render(<CodeEditor value="a" onChange={() => undefined} language="text" ariaLabel="Off" disabled placeholder="type here" />);
  expect(editorView().state.readOnly).toBe(true);
  expect(content().getAttribute("contenteditable")).toBe("false");
});

test("falls back to a labelled textarea when the browser lacks the editor APIs", async () => {
  const observer = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
  Reflect.deleteProperty(globalThis, "ResizeObserver");
  try {
    expect(codeEditorSupported()).toBe(false);
    const seen: string[] = [];
    await render(<Controlled initial="{}" seen={seen} language="json" ariaLabel="Settings JSON" readOnly={false} placeholder="{}" />);
    const area = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Settings JSON"]');
    if (area === null) throw new Error("missing fallback");
    expect(area.value).toBe("{}");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, '{"a":1}');
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(seen).toEqual(['{"a":1}']);
    await act(async () => button("Focus").click());
    expect(document.activeElement).toBe(area);
  } finally {
    if (observer) Object.defineProperty(globalThis, "ResizeObserver", observer);
  }
});
