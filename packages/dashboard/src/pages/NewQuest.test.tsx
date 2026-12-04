import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { ScopeProvider } from "../scope";
import { NewQuest } from "./NewQuest";

const window = new Window({ url: "http://new-quest.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event,
  HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(project: string | null = null) {
  const requests: unknown[] = [];
  const first = Promise.withResolvers<Response>();
  setHttpClient(createApiClient("http://new-quest.test", async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === "/api/requests" && request.method === "POST") {
      requests.push(await request.json());
      return requests.length === 1 ? first.promise : Response.json({ ok: true });
    }
    if (pathname === "/api/repos") {
      return Response.json(project === null ? [] : [{ id: project, name: "checkout", path: "/tmp/checkout" }]);
    }
    return Response.json({ items: [] });
  }));
  window.localStorage.setItem("arise.scope", JSON.stringify({ scope: "project", repo: project }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ScopeProvider><NewQuest /></ScopeProvider></QueryClientProvider>));
  const prompt = host.querySelector<HTMLInputElement>('[aria-label="Quest prompt"]');
  const submit = host.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!prompt || !submit) throw new Error("Missing composer controls");
  return {
    prompt,
    submit,
    requests,
    host,
    edit: (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(prompt, text);
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    }),
    clickSubmit: async () => {
      await act(async () => submit.click());
      await act(async () => { await Bun.sleep(30); });
    },
    finishFirst: () => act(async () => {
      first.resolve(Response.json({ ok: true }));
      await Bun.sleep(30);
    }),
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
      window.localStorage.clear();
    },
  };
}

test("a draft edited while issuing survives success until it is explicitly submitted", async () => {
  const view = await render();
  const originalPrompt = "First quest";
  const nextDraft = "  Réparer la quête — 東京 🧭  ";
  try {
    await view.edit(originalPrompt);
    await view.clickSubmit();
    expect(view.requests).toEqual([{ text: originalPrompt, source: "http" }]);
    expect(view.submit.textContent).toBe("Issuing…");
    expect(view.submit.disabled).toBe(true);
    expect(view.prompt.disabled || view.prompt.readOnly).toBe(false);
    await view.edit(nextDraft);
    await view.finishFirst();
    expect(view.submit.textContent).toBe("Issue quest");
    expect(view.requests).toHaveLength(1);
    expect(view.prompt.value).toBe(nextDraft);

    await view.clickSubmit();
    expect(view.requests).toEqual([{ text: originalPrompt, source: "http" }, { text: nextDraft, source: "http" }]);
    expect(view.submit.disabled).toBe(false);
    expect(view.prompt.value).toBe("");
  } finally {
    await view.close();
  }
});

test("editing back to the submitted text still creates a new draft", async () => {
  const view = await render();
  const originalPrompt = "First quest";
  try {
    await view.edit(originalPrompt);
    await view.clickSubmit();
    expect(view.submit.textContent).toBe("Issuing…");
    await view.edit("A different draft");
    await view.edit(originalPrompt);
    await view.finishFirst();
    expect(view.submit.textContent).toBe("Issue quest");
    expect(view.requests).toEqual([{ text: originalPrompt, source: "http" }]);
    expect(view.prompt.value).toBe(originalPrompt);
  } finally {
    await view.close();
  }
});

test("pipeline-defined omits repo even with a Project selected", async () => {
  const view = await render("project-id");
  try {
    const trigger = view.host.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Repository"]');
    await act(async () => trigger?.click());
    const option = view.host.querySelector<HTMLElement>('[role="listbox"][aria-label="Repository"] [role="option"]');
    expect(option?.textContent).toContain("pipeline-defined");
    await act(async () => option?.click());
    await view.edit("Let the pipeline decide");
    await view.clickSubmit();
    expect(view.requests).toEqual([{ text: "Let the pipeline decide", source: "http" }]);
    await view.finishFirst();
  } finally {
    await view.close();
  }
});
