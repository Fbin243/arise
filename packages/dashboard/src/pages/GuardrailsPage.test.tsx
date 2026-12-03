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
  const calls: { path: string; method: string; body?: unknown }[] = [];
  setHttpClient(
    createApiClient("http://guardrails.test", async (input, init) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.pathname === "/api/registry/validate") return Response.json({ ok: true, problems: [], files: 1 });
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
  expect(packed.container.textContent).not.toContain("Validate");
  await act(async () => cleanup());
  const mine = await render(2, "g0");
  expect(mine.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Guardrail YAML"]')?.readOnly).toBe(false);
  expect(mine.container.textContent).toContain("Save");
  expect(mine.container.textContent).toContain("Run test");
  const editor = mine.container.querySelector('[aria-label="Guardrail editor"]');
  const validate = [...editor?.querySelectorAll("button") ?? []].find((button) => button.textContent === "Validate");
  expect([...editor?.querySelectorAll("header button") ?? []].map((button) => button.textContent)).toEqual(["Disable", "Delete", "Save", "Validate"]);
  await act(async () => validate?.click());
  await act(async () => { await Bun.sleep(20); });
  expect(editor?.querySelector('[role="status"]')?.textContent).toContain("Saved entry");
  expect(mine.calls.filter(({ method }) => method !== "GET")).toEqual([{ path: "/api/registry/validate", method: "POST", body: { path: "/g0" } }]);
});

test("a guardrail draft reports local YAML errors and Save keeps the latest text", async () => {
  const { container, calls } = await render(2, "g0");
  const editor = container.querySelector('[aria-label="Guardrail editor"]');
  const area = editor?.querySelector("textarea");
  if (!editor || !area) throw new Error("Missing guardrail editor");
  const [save, validate] = [...editor.querySelectorAll<HTMLButtonElement>("header button")].slice(-2);
  const status = editor.querySelector("[role=status]");
  const change = async (text: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, text);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await change("");
  await act(async () => { validate?.click(); await Bun.sleep(20); });
  expect(status?.textContent).toContain("YAML must be a mapping");
  const raw = "on: [afterAgent]\nrun: updated\n";
  await change(raw);
  expect(status?.textContent).toBe("");
  await act(async () => { validate?.click(); await Bun.sleep(20); });
  expect(status?.textContent).toContain("Draft (browser): YAML syntax and mapping checked");
  expect(calls.every(({ method }) => method === "GET")).toBe(true);
  await act(async () => save?.click());
  expect(calls.find(({ method }) => method === "PUT")).toEqual({ path: "/api/guardrails/g0", method: "PUT", body: { raw } });
});
