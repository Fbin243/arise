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

test("blank prompts explain what to fix and a corrected prompt submits unchanged", async () => {
  const view = await render();
  const text = "  Réparer la quête — 東京 🧭  ";
  const expectRequired = () => {
    const message = view.host.querySelector<HTMLElement>('[role="alert"]');
    expect(message?.textContent).toBe("A quest description is required");
    expect(message?.checkVisibility()).toBe(true);
    expect(view.prompt.nextElementSibling).toBe(message);
    expect(view.prompt.getAttribute("aria-invalid")).toBe("true");
    expect(message?.id).toBeTruthy();
    expect(view.prompt.getAttribute("aria-describedby")).toBe(message?.id ?? null);
    expect(document.activeElement).toBe(view.prompt);
    expect(view.requests).toHaveLength(0);
  };
  try {
    view.submit.focus();
    await view.clickSubmit();
    expectRequired();
    const description = view.prompt.getAttribute("aria-describedby");

    await view.edit(" \t ");
    expectRequired();
    await view.edit(text);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe("");
    await view.edit(" \t ");
    view.submit.focus();
    await view.clickSubmit();
    expectRequired();
    expect(view.prompt.getAttribute("aria-describedby")).toBe(description);

    await view.edit(text);
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe("");
    expect(view.prompt.getAttribute("aria-invalid")).toBeNull();
    expect(view.prompt.getAttribute("aria-describedby")).toBeNull();

    await view.clickSubmit();
    expect(view.requests).toEqual([{ text, source: "http" }]);
    expect(view.submit.textContent).toBe("Issuing…");
    expect(view.submit.disabled).toBe(true);
    const status = view.host.querySelector<HTMLElement>('[role="status"]');
    expect(status?.textContent).toBe("");
    await view.finishFirst();
    expect(status?.textContent).toBe("Quest submitted");
    expect(status?.checkVisibility()).toBe(true);
    expect(view.submit.textContent).toBe("Issue quest");
    expect(view.submit.disabled).toBe(false);
    expect(view.prompt.value).toBe("");
  } finally {
    await view.close();
  }
});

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
