import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "./api";
import { RuntimeQuestions } from "./RuntimeQuestions";

const window = new Window({ url: "http://localhost" });
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Event", "IS_REACT_ACT_ENVIRONMENT"]) {
  saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  const value = name === "IS_REACT_ACT_ENVIRONMENT" ? true : Reflect.get(window, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  client.clear();
  host.remove();
});
afterAll(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  window.happyDOM.abort();
});

test("pending questions keep their draft through refresh and active-session changes", async () => {
  const form = { id: "question", sessionID: "session", title: "A question", fields: [{ key: "decision", title: "Decision", type: "string" }] };
  let forms = [form];
  let reply: unknown;
  let reads = 0;
  setHttpClient(createApiClient("http://questions.test", async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      reply = await request.json();
      forms = [];
      return Response.json({ ok: true });
    }
    reads++;
    return Response.json({ forms });
  }));
  const render = async (active: boolean) => {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><RuntimeQuestions questId="quest" sessionId="session" active={active} /></QueryClientProvider>);
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  };
  await render(false);
  const input = host.querySelector("input");
  if (!input) throw new Error("Missing question input");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "keep my answer");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  forms = [{ ...form, title: "Updated question" }];
  await act(async () => { await client.invalidateQueries({ queryKey: ["runtime-forms", "quest", "session"] }); });
  await render(true);
  expect(host.querySelector("input")?.value).toBe("keep my answer");
  expect(host.textContent).toContain("Updated question");
  expect(reads).toBe(2);
  await act(async () => {
    host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  expect(reply).toEqual({ answer: { decision: "keep my answer" } });
  expect(host.querySelector("form")).toBeNull();
});

test("renders question text and descriptions as markdown with code and JSON blocks", async () => {
  const description = 'Apply this config?\n\n```json\n{"retries": 3}\n```\n\n```ts\nconst a = 1;\n```';
  const form = { id: "q2", sessionID: "session", title: "Review **config**", fields: [{ key: "decision", title: "Decision", description, type: "string" }] };
  setHttpClient(createApiClient("http://questions.test", async () => Response.json({ forms: [form] })));
  await act(async () => {
    root.render(<QueryClientProvider client={client}><RuntimeQuestions questId="quest" sessionId="session" /></QueryClientProvider>);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(host.querySelector("strong")?.textContent).toBe("config");
  expect(host.textContent).toContain('"retries"');
  expect(host.textContent).toContain("const a = 1;");
  expect(host.textContent).not.toContain("```");
  expect(host.querySelector("input")?.getAttribute("aria-label")).toBe("Decision");
});

test("answers by visible options without nested frames or a dropdown", async () => {
  const form = { id: "choices", sessionID: "session", title: "Environment", fields: [{
    key: "region", title: "Where should I run?", type: "string", custom: false,
    options: [{ value: "local", label: "**Local**", description: "An isolated workspace" }, { value: "sandbox", label: "Sandbox" }],
  }] };
  let reply: unknown;
  setHttpClient(createApiClient("http://questions.test", async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST") {
      reply = await request.json();
      return Response.json({ ok: true });
    }
    return Response.json({ forms: [form] });
  }));
  await act(async () => {
    root.render(<QueryClientProvider client={client}><RuntimeQuestions questId="quest" sessionId="session" /></QueryClientProvider>);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  expect(host.querySelector("form")?.className).not.toContain("rounded border");
  expect(host.querySelector("datalist")).toBeNull();
  expect(host.querySelector('input[type="text"]')).toBeNull();
  expect(host.querySelector("strong")?.textContent).toBe("Local");
  expect(host.textContent).toContain("An isolated workspace");
  const option = host.querySelector<HTMLInputElement>('input[value="sandbox"]');
  if (!option) throw new Error("Missing option");
  await act(async () => { option.click(); });
  expect(option.checked).toBe(true);
  await act(async () => {
    host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  expect(reply).toEqual({ answer: { region: "sandbox" } });
});
