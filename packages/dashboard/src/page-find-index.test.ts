import { afterAll, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { indexedMatches, type FindSource } from "./page-find-index";
import type { PageMatch } from "./page-find";

const window = new Window();
const original = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
Object.defineProperty(globalThis, "window", { value: window, configurable: true, writable: true });
Object.defineProperty(globalThis, "document", { value: window.document, configurable: true, writable: true });
afterAll(async () => {
  if (original) Object.defineProperty(globalThis, "window", original);
  else Reflect.deleteProperty(globalThis, "window");
  if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
  else Reflect.deleteProperty(globalThis, "document");
  await window.happyDOM.close();
});

test("large loaded indexes yield between chunks and only include sources in the current page", async () => {
  const root = document.createElement("main");
  const child = document.createElement("section");
  const outside = document.createElement("section");
  root.append(child);
  let clock = 0;
  const now = spyOn(performance, "now").mockImplementation(() => clock += 10);
  const source: FindSource = {
    element: child,
    *matches() {
      for (let index = 0; index < 3; index++) yield [{ element: child, start: index, end: index + 1, range: null, control: null }];
    },
  };
  const excluded: FindSource = { element: outside, *matches() { throw new Error("Not in the current page"); } };
  let result: PageMatch[] = [];
  try {
    const complete = new Promise<void>((resolve) => indexedMatches(root, "text", new Set([source, excluded]), (matches) => { result = matches; resolve(); }));
    expect(result).toHaveLength(0);
    await complete;
    expect(result.map((match) => match.start)).toEqual([0, 1, 2]);
  } finally {
    now.mockRestore();
  }
});

test("changing queries can cancel unfinished index work without publishing stale matches", async () => {
  const root = document.createElement("main");
  let clock = 0;
  const now = spyOn(performance, "now").mockImplementation(() => clock += 10);
  let visited = 0;
  let published = false;
  const source: FindSource = {
    element: root,
    *matches() {
      for (let index = 0; index < 3; index++) { visited++; yield [{ element: root, start: index, end: index + 1, range: null, control: null }]; }
    },
  };
  try {
    const cancel = indexedMatches(root, "text", new Set([source]), () => { published = true; });
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(visited).toBe(1);
    expect(published).toBe(false);
  } finally {
    now.mockRestore();
  }
});
