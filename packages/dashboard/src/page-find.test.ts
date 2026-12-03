import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { findInPage, findText, samePageMatches } from "./page-find";

test("chunked normalization keeps exact offsets across ASCII runs, combining marks and expanded Unicode", () => {
  const text = "Alpha \n ée\u0301 Beta 😀 gamma";
  expect(findText(text, "ee beta")).toEqual([{ start: text.indexOf("é"), end: text.indexOf("Beta") + 4 }]);
  expect(findText("가 and emoji 😀", "가")).toEqual([{ start: 0, end: 1 }]);
  expect(findText("Literal [a].* and [a].*", "[a].*")).toEqual([{ start: 8, end: 13 }, { start: 18, end: 23 }]);
  expect(findText("x \u0301  y", "x y")).toEqual([{ start: 0, end: 6 }]);
});
import { highlightMatches, revealPageMatch } from "./page-find-highlight";
import { controlMatchRects } from "./page-find-control";

const window = new Window();
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  document: window.document, Node: window.Node, Text: window.Text, NodeFilter: window.NodeFilter,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  getComputedStyle: window.getComputedStyle.bind(window),
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
afterEach(() => document.body.replaceChildren());
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function page(html: string): HTMLElement {
  const root = document.createElement("main");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

test("find text folds case, Vietnamese accents, decomposed marks and whitespace while preserving offsets", () => {
  const value = "😀 Đường\n  DẪN e\u0301";
  expect(findText(value, "DUONG DAN")).toEqual([{ start: 3, end: 14 }]);
  expect(findText(value, "é")).toEqual([{ start: 15, end: 17 }]);
  expect(findText("One one ONE", "one")).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 11 }]);
  expect(findText("data", " \n ")).toEqual([]);
  expect(findText("data", "missing")).toEqual([]);
});

test("find crosses inline markup and indexes closed nested details without changing their state", () => {
  const root = page("<details><summary>Outer</summary><details><summary>Inner</summary><p>Hidden <strong>model</strong> rates</p></details></details>");
  const matches = findInPage(root, "hidden MODEL rates");
  expect(matches).toHaveLength(1);
  expect(matches[0]?.range?.toString()).toBe("Hidden model rates");
  expect(root.querySelectorAll("details[open]").length).toBe(0);
  const current = matches[0];
  if (!current) throw new Error("Missing match");
  const cleanup = revealPageMatch(current);
  expect(root.querySelectorAll("details[open]").length).toBe(2);
  cleanup();
  expect(root.querySelectorAll("details[open]").length).toBe(2);
});

test("find includes safe control values but excludes passwords, hidden content, scripts, toolbar and accessibility duplicates", () => {
  const root = page(`<p>needle</p><input value="needle"><input type="search" value="needle"><textarea>needle</textarea>
    <input type="password" value="needle"><input type="hidden" value="needle"><input style="visibility:hidden" value="needle">
    <p hidden>needle</p><p style="display:none">needle</p><p aria-hidden="true">needle</p><p inert>needle</p>
    <p class="sr-only">needle</p><p data-page-find>needle</p><p data-page-find-ignore>needle</p><script>needle</script>`);
  const matches = findInPage(root, "needle");
  expect(matches).toHaveLength(4);
  expect(matches.map((match) => match.element.tagName)).toEqual(["P", "INPUT", "INPUT", "TEXTAREA"]);
  expect(findInPage(root, "")).toEqual([]);
  expect(samePageMatches(matches, findInPage(root, "needle"))).toBe(true);
  expect(samePageMatches(matches, [])).toBe(false);
});

test("find detects changed ranges, reveals clipped text and selects textarea matches without stealing focus", () => {
  const root = page('<p class="truncate">first needle</p><textarea>line one\nneedle end</textarea><input value="other">');
  const before = findInPage(root, "needle");
  const first = before[0];
  const second = before[1];
  if (!first || !second) throw new Error("Missing matches");
  const release = revealPageMatch(first);
  const unhighlight = highlightMatches(before, first);
  expect(first.element.hasAttribute("data-page-find-expanded")).toBe(true);
  expect(first.element.hasAttribute("data-page-find-current")).toBe(true);
  release();
  unhighlight();
  expect(first.element.hasAttribute("data-page-find-expanded")).toBe(false);
  expect(first.element.hasAttribute("data-page-find-current")).toBe(false);
  const input = root.querySelector("input");
  input?.focus();
  revealPageMatch(second)();
  expect(second.control?.selectionStart).toBe(9);
  expect(second.control?.selectionEnd).toBe(15);
  expect(document.activeElement).toBe(input);
  first.element.prepend("prefix ");
  expect(samePageMatches(before, findInPage(root, "needle"))).toBe(false);
});

test("indexed range recovery includes only explicitly marked visible accessibility-hidden previews", () => {
  const root = page(`<p aria-hidden="true" data-page-find-preview>visible needle</p>
    <p aria-hidden="true">unmarked needle</p>
    <p aria-hidden="true" data-page-find-preview hidden>hidden needle</p>
    <div aria-hidden="true"><p aria-hidden="true" data-page-find-preview>nested needle</p></div>`);
  expect(findInPage(root, "needle")).toEqual([]);
  const matches = findInPage(root, "needle", true);
  expect(matches.map((match) => match.element.textContent)).toEqual(["visible needle"]);
  expect(matches[0]?.range?.toString()).toBe("needle");
});

test("find uses custom highlight ranges when supported and removes them on close", () => {
  const highlights = new Map<string, Set<Range>>();
  class TestHighlight extends Set<Range> {
    constructor(...ranges: Range[]) {
      super(ranges);
    }
  }
  const css = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  const highlight = Object.getOwnPropertyDescriptor(globalThis, "Highlight");
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: { highlights } });
  Object.defineProperty(globalThis, "Highlight", { configurable: true, value: TestHighlight });
  try {
    const matches = findInPage(page("<p>match match</p>"), "match");
    const cleanup = highlightMatches(matches, matches[1]);
    expect(highlights.get("page-find")?.size).toBe(2);
    expect(highlights.get("page-find-current")?.size).toBe(1);
    cleanup();
    expect(highlights.size).toBe(0);
  } finally {
    if (css) Object.defineProperty(globalThis, "CSS", css);
    else Reflect.deleteProperty(globalThis, "CSS");
    if (highlight) Object.defineProperty(globalThis, "Highlight", highlight);
    else Reflect.deleteProperty(globalThis, "Highlight");
  }
});

test("find paints every matching range without the custom highlight API and cleans up overlays", () => {
  const root = page("<p>match match</p>");
  const matches = findInPage(root, "match");
  for (const [index, match] of matches.entries()) {
    Object.defineProperty(match.range, "getClientRects", { value: () => [
      new window.DOMRect(20 + index * 60, 120, 40, 18),
    ] });
  }
  const cleanup = highlightMatches(matches, matches[1]);
  expect(document.querySelectorAll("[data-page-find-highlight]").length).toBe(2);
  const active = document.querySelector<HTMLElement>("[data-page-find-highlight=current]");
  expect(active?.style.left).toBe("80px");
  expect(active?.style.width).toBe("40px");
  expect(root.textContent).toBe("match match");
  cleanup();
  expect(document.querySelector("[data-page-find-overlay]")).toBeNull();
});

test("control matches use clipped text geometry without changing field contents or focus", () => {
  const root = page('<textarea>first needle last</textarea><input value="needle">');
  const matches = findInPage(root, "needle");
  const textarea = matches[0]?.control;
  if (!textarea) throw new Error("Missing control");
  Object.defineProperty(textarea, "getBoundingClientRect", { value: () => new window.DOMRect(20, 100, 200, 60) });
  for (const [key, value] of Object.entries({ clientWidth: 200, clientHeight: 60, scrollTop: 10, scrollLeft: 5 })) {
    Object.defineProperty(textarea, key, { value });
  }
  const createRange = document.createRange.bind(document);
  Object.defineProperty(document, "createRange", { configurable: true, value: () => {
    const range = createRange();
    Object.defineProperty(range, "getClientRects", { value: () => [
      new window.DOMRect(15, 105, 45, 20), new window.DOMRect(250, 200, 40, 20),
    ] });
    return range;
  } });
  try {
    const match = matches[0];
    if (!match) throw new Error("Missing match");
    expect(controlMatchRects(match)).toEqual([{ left: 20, top: 100, width: 35, height: 15 }]);
    const release = highlightMatches(matches, match);
    expect(document.querySelectorAll("[data-page-find-highlight=current]").length).toBe(1);
    expect(textarea.value).toBe("first needle last");
    expect(root.querySelector("[data-page-find-ignore]")).toBeNull();
    release();
    expect(document.querySelector("[data-page-find-overlay]")).toBeNull();
  } finally {
    Reflect.deleteProperty(document, "createRange");
  }
});
