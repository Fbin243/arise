import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { CompiledTrigger } from "../api";
import { buildTriggerIndex, triggersOf } from "../triggers-model";
import { CardTriggers } from "./CardTriggers";

const window = new Window({ url: "http://card-triggers.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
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

function row(id: string, origin: CompiledTrigger["origin"], owner: string | null, when: string[]): CompiledTrigger {
  return {
    id,
    source: origin,
    origin,
    owner,
    when,
    ifExpr: null,
    filterScript: null,
    dedupeKey: null,
    debounceMs: null,
    maxWaitMs: null,
    rateLimit: null,
    concurrency: null,
    action: { uses: "pipeline.start" },
  };
}

async function render(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  await act(async () => root.render(node));
  return container;
}

test("indexes 1500 triggers once and answers each of 500 cards without scanning", () => {
  const rows: CompiledTrigger[] = [];
  for (let i = 0; i < 500; i += 1) {
    rows.push(row(`cron:j${String(i)}`, "cron", `j${String(i)}`, [`cron.j${String(i)}`]));
    rows.push(row(`mine-${String(i)}`, "managed", null, [`cron.j${String(i)}`]));
    rows.push(row(`hook-${String(i)}`, "managed", null, [`hook.h${String(i)}.ready`]));
  }
  const index = buildTriggerIndex(rows);
  expect(index.generated.size).toBe(500);
  for (let i = 0; i < 500; i += 1) {
    const found = triggersOf(index, "cron", `j${String(i)}`);
    expect(found.generated.map((r) => r.id)).toEqual([`cron:j${String(i)}`]);
    expect(found.yours.map((r) => r.id)).toEqual([`mine-${String(i)}`]);
  }
  expect(triggersOf(index, "webhook", "h3").yours.map((r) => r.id)).toEqual(["hook-3"]);
  expect(triggersOf(index, "cron", "none")).toEqual({ generated: [], yours: [] });
});

test("mounts the trigger list only after opening and links to user triggers", async () => {
  const index = buildTriggerIndex([row("cron:a", "cron", "a", ["cron.a"]), row("mine", "managed", null, ["cron.a"])]);
  const container = await render(<CardTriggers index={index} origin="cron" id="a" />);
  expect(container.querySelector("[data-card-triggers]")).toBeNull();
  const toggle = container.querySelector<HTMLButtonElement>("button");
  expect(toggle?.textContent).toBe("Triggers (2)");
  await act(async () => toggle?.click());
  const list = container.querySelector("[data-card-triggers]");
  expect(list?.textContent).toContain("generated");
  expect(list?.textContent).toContain("Open in Triggers");
});

test("explains a deliver only webhook and hides the panel for plain cards", async () => {
  const index = buildTriggerIndex([]);
  const withNote = await render(<CardTriggers index={index} origin="webhook" id="q" empty="No trigger is generated (deliver only)" />);
  expect(withNote.textContent).toContain("No trigger is generated");
  await act(async () => cleanup());
  const plain = await render(<CardTriggers index={index} origin="cron" id="q" />);
  expect(plain.textContent).toBe("");
  await act(async () => cleanup());
  const loading = await render(<CardTriggers index={undefined} origin="cron" id="q" />);
  expect(loading.textContent).toBe("");
});
