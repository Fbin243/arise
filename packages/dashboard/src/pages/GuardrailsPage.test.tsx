import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { ToastProvider } from "../components/Toast";
import { ScopeProvider } from "../scope";
import { GuardrailsPage } from "./GuardrailsPage";

const window = new Window({ url: "http://guardrails.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  Event: window.Event,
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

function entry(id: string, origin: string) {
  return { id, origin, path: `/${id}`, shadowedBy: null, enabled: true, on: ["afterAgent"], run: "scripts/g.py", description: "d", problems: [] };
}

async function render(count: number, id: string | null) {
  const calls: { path: string; method: string }[] = [];
  setHttpClient(
    createApiClient("http://guardrails.test", async (input, init) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, method: init?.method ?? "GET" });
      if (url.pathname === "/api/guardrails") {
        const items = Array.from({ length: count }, (_, index) => entry(`g${String(index)}`, "user"));
        return Response.json({ items: [...items, entry("packed", "pack:a/b@1")], problems: [] });
      }
      const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      return Response.json({ ...entry(name, name === "packed" ? "pack:a/b@1" : "user"), raw: "on: [afterAgent]\nrun: x\n" });
    }),
  );
  window.localStorage.clear();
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
          <ToastProvider>
            <GuardrailsPage route={{ tab: "guardrails", id }} />
          </ToastProvider>
        </ScopeProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await Bun.sleep(40);
  });
  return { container, calls };
}

test("windows 500 guardrails and never writes while browsing", async () => {
  const { container, calls } = await render(500, null);
  const rows = container.querySelectorAll("[data-nav-item]");
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(100);
  expect(container.querySelector("textarea")).toBeNull();
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("a pack guardrail is read only and a user guardrail offers save and test", async () => {
  const packed = await render(2, "packed");
  expect(packed.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Guardrail YAML"]')?.readOnly).toBe(true);
  expect(packed.container.textContent).toContain("Defined by pack:a/b@1");
  expect(packed.container.textContent).not.toContain("Save");
  await act(async () => cleanup());
  const mine = await render(2, "g0");
  expect(mine.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Guardrail YAML"]')?.readOnly).toBe(false);
  expect(mine.container.textContent).toContain("Save");
  expect(mine.container.textContent).toContain("Run test");
});
