import { afterAll, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { createTranscriptViewport } from "./transcript-viewport";

const window = new Window({ url: "http://transcript-geometry.test" });
const original = Object.getOwnPropertyDescriptor(globalThis, "document");
Object.defineProperty(globalThis, "document", { configurable: true, value: window.document });

afterAll(async () => {
  if (original) Object.defineProperty(globalThis, "document", original);
  else Reflect.deleteProperty(globalThis, "document");
  await window.happyDOM.close();
});

function rectangle(top: number, height: number, left = 48): DOMRect {
  return { x: left, y: top, left, right: 800, width: 800 - left, top, bottom: top + height, height, toJSON: () => ({}) };
}

test.each([100, 10000])("anchor lookup stays logarithmic with %s mounted entries in an indented turn", (count) => {
  const viewport = document.createElement("div");
  const turn = document.createElement("li");
  turn.setAttribute("data-transcript-anchor", "");
  const details = document.createElement("details");
  details.open = true;
  const history = document.createElement("div");
  viewport.append(turn);
  turn.append(details);
  details.append(history);
  const selected = Math.floor(count / 2);
  viewport.scrollTop = selected * 20;
  let growth = 0;
  let measured = 0;
  Object.defineProperties(viewport, {
    scrollHeight: { get: () => count * 20 + growth },
    clientHeight: { value: 200 },
  });
  viewport.getBoundingClientRect = () => rectangle(0, 200, 0);
  for (const element of [turn, details, history]) {
    element.getBoundingClientRect = () => rectangle(-viewport.scrollTop, count * 20 + growth);
  }
  let target: HTMLElement | undefined;
  for (let index = 0; index < count; index += 1) {
    const entry = document.createElement("div");
    entry.setAttribute("data-transcript-anchor", "");
    entry.setAttribute("data-transcript-entry", "");
    entry.getBoundingClientRect = () => {
      measured += 1;
      const shift = index >= selected ? growth : 0;
      return rectangle(index * 20 + shift - viewport.scrollTop, 20);
    };
    history.append(entry);
    if (index === selected) target = entry;
  }
  const query = spyOn(viewport, "querySelectorAll");
  const hitTest = spyOn(document, "elementFromPoint").mockImplementation(() => turn);
  try {
    const scroll = createTranscriptViewport(viewport, () => undefined);
    scroll.read(false);
    expect(measured).toBeLessThan(20);
    measured = 0;
    growth = 80;
    scroll.update(false);
    expect(viewport.scrollTop).toBe(selected * 20 + 80);
    expect(target?.getBoundingClientRect().top).toBe(0);
    expect(measured).toBeLessThan(25);
    expect(query).not.toHaveBeenCalled();
    expect(hitTest).not.toHaveBeenCalled();
  } finally {
    query.mockRestore();
    hitTest.mockRestore();
  }
});

test("empty or out-of-view content keeps the saved numeric position", () => {
  const viewport = document.createElement("div");
  const below = document.createElement("div");
  below.setAttribute("data-transcript-anchor", "");
  below.getBoundingClientRect = () => rectangle(300, 40);
  viewport.getBoundingClientRect = () => rectangle(0, 200, 0);
  Object.defineProperties(viewport, { scrollHeight: { value: 2000 }, clientHeight: { value: 200 } });
  viewport.scrollTop = 400;
  const scroll = createTranscriptViewport(viewport, () => undefined);
  scroll.read(false);
  viewport.append(below);
  scroll.update(false);
  expect(viewport.scrollTop).toBe(400);
  scroll.read(false);
  below.remove();
  scroll.update(false);
  expect(viewport.scrollTop).toBe(400);
});
