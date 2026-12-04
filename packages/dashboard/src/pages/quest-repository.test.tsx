import { afterAll, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { setup } from "../../../server/src/app/test-support";
import { setHttpClient } from "../api";
import { ScopeProvider } from "../scope";
import { Shell } from "../Shell";
import { QuestsPage } from "./QuestsPage";

const origin = "http://127.0.0.1:7777";
const window = new Window({ url: origin });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event, Node: window.Node,
  HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, MutationObserver: window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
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

const route = { tab: "quests", id: null } as const;

async function waitFor<T>(read: () => T | null | undefined, label: string): Promise<T> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const value = read();
    if (value != null) return value;
    await act(async () => { await Bun.sleep(10); });
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <ScopeProvider>
        <Shell route={route}><QuestsPage route={route} /></Shell>
      </ScopeProvider>
    </QueryClientProvider>,
  ));
  return {
    host,
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    },
  };
}

async function openMenu(host: HTMLElement, name: string) {
  const trigger = await waitFor(() => host.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${name}"]`), name);
  await act(async () => trigger.click());
  return await waitFor(() => host.querySelector(`[role="listbox"][aria-label="${name}"]:not([inert])`), `${name} options`);
}

function pickOption(menu: Element, index: number) {
  const option = menu.querySelectorAll<HTMLElement>('[role="option"]')[index];
  if (!option) throw new Error(`Missing option ${String(index)} in ${menu.getAttribute("aria-label")}`);
  return act(async () => option.click());
}

async function issueQuest(host: HTMLElement, text: string) {
  const pipeline = await openMenu(host, "Pipeline");
  const enabled = await waitFor(
    () => [...pipeline.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("repo-check")),
    "enabled repo-check pipeline",
  );
  await act(async () => enabled.click());
  const prompt = host.querySelector<HTMLInputElement>('[aria-label="Quest prompt"]');
  const submit = host.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!prompt || !submit) throw new Error("Missing quest composer controls");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(prompt, text);
    prompt.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => submit.click());
}

test.each(["Project default", "explicit Repository choice"])("%s issues to the second checkout and survives a board refresh", async (selection) => {
  const s = setup({}, undefined, {
    "pipelines/repo-check.yaml": "id: repo-check\nsteps:\n  - { id: review, uses: approval, with: { message: Review } }\n",
  });
  const path = join(s.dir, "other", "proj");
  mkdirSync(path, { recursive: true });
  const second = s.engine.config.registerRepo(path);
  const repos = s.engine.store.repos.all();
  const firstIndex = repos.findIndex((repo) => repo.id === s.rt.id) + 1;
  const secondIndex = repos.findIndex((repo) => repo.id === second.id) + 1;
  const responses: number[] = [];
  setHttpClient(createApiClient(origin, async (input, init) => {
    const request = new Request(input, init);
    const response = await s.app.request(request);
    if (new URL(request.url).pathname === "/api/requests") responses.push(response.status);
    return response;
  }));
  window.localStorage.clear();
  const view = await mount();
  try {
    await waitFor(() => view.host.querySelector('[aria-label="Quest board"]'), "initial board");
    const project = await openMenu(view.host, "Project");
    await waitFor(() => project.querySelectorAll('[role="option"]')[2], "registered projects");
    const projectLabels = project.textContent;
    await pickOption(project, selection === "Project default" ? secondIndex : firstIndex);
    const repository = await openMenu(view.host, "Repository");
    const repositoryLabels = repository.textContent;
    if (selection === "explicit Repository choice") await pickOption(repository, secondIndex);
    await issueQuest(view.host, selection);
    await waitFor(() => responses[0], "POST /api/requests");
    expect(responses).toEqual([201]);
    const quest = s.engine.store.quests.all()[0];
    if (!quest) throw new Error("The accepted request did not persist a quest");
    expect(quest.repo_id).toBe(second.id);
    expect(quest.pipeline).toBe("repo-check");
    for (const labels of [projectLabels, repositoryLabels]) {
      expect(labels).toContain(s.repo);
      expect(labels).toContain(path);
    }
    if (selection === "explicit Repository choice") await pickOption(await openMenu(view.host, "Project"), secondIndex);
    const selector = `[aria-label="Quest board"] [data-nav-item="${quest.id}"]`;
    expect(await waitFor(() => view.host.querySelector(selector), "quest after mutation invalidation")).not.toBeNull();
    const refreshed = await mount();
    try {
      expect(await waitFor(() => refreshed.host.querySelector(selector), "quest on refreshed board")).not.toBeNull();
    } finally {
      await refreshed.close();
    }
  } finally {
    await view.close();
    await Promise.all([s.rt.dispatcher.idle(), second.dispatcher.idle(), s.engine.config.base.dispatcher.idle()]);
    s.engine.close();
    rmSync(s.dir, { recursive: true, force: true });
  }
});
