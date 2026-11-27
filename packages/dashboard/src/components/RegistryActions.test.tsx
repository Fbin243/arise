import { afterAll, afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { setHttpClient, type EntryDetail } from "../api";
import { agentsConfig, pipelinesConfig } from "../pages/registry-configs";
import { RegistryEditor } from "./RegistryEditor";
import { RegistryList } from "./RegistryList";

const window = new Window({ url: "http://registry.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, navigator: window.navigator, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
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

async function render(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
  await act(async () => { await Bun.sleep(20); });
  return container;
}

function buttons(container: ParentNode, label: string) {
  return [...container.querySelectorAll("button")].filter((node) => node.textContent === label);
}

function expectIconAction(node: HTMLButtonElement | undefined, color: string, icon: string) {
  expect(node).toBeDefined();
  expect(node?.querySelector(":scope > [data-icon-action]") !== null).toBe(true);
  expect(node?.querySelector(".sr-only")?.textContent).toBe(node?.textContent);
  expect(node?.className).toContain("icon-action");
  expect(node?.className).toContain(color);
  expect(node?.className).not.toContain("text-accent-ink");
  expect(node?.querySelector(`svg.lucide-${icon}`) !== null).toBe(true);
}

for (const noun of ["pipeline", "agent"]) {
  test(`New ${noun} stays an accessible cyan icon action even when the registry is empty or loading`, async () => {
    let created = 0;
    const container = await render(<RegistryList title={`${noun}s`} noun={noun} items={undefined} loading selected={null}
      onSelect={() => undefined} onNew={() => { created += 1; }} />);
    const create = buttons(container, `New ${noun}`)[0];
    expectIconAction(create, "text-accent", "file-plus-2");
    expect(create?.disabled).toBe(false);
    await act(async () => create?.click());
    expect(created).toBe(1);
  });
}

async function enterId(container: ParentNode) {
  const input = container.querySelector("input");
  if (!input) throw new Error("Missing new entry id");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, "example");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

for (const config of [pipelinesConfig, agentsConfig]) {
  test(`${config.noun} has green icon-only Save actions above and below the editor and saves the draft`, async () => {
    const writes: unknown[] = [];
    const saved: string[] = [];
    let finish: (() => void) | undefined;
    setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
      if (init?.method !== "PUT") return Response.json({});
      writes.push(JSON.parse(String(init.body)));
      await new Promise<void>((resolve) => { finish = resolve; });
      return Response.json({ id: "example", scope: "user", reloadProblems: [] });
    }));
    const container = await render(<RegistryEditor kind={config.kind} noun={config.noun} entry={null} fields={config.fields}
      template={config.template} onSaved={(id) => saved.push(id)} onDeleted={() => undefined} />);
    const saves = buttons(container, "Save");
    expect(saves).toHaveLength(2);
    for (const save of saves) expectIconAction(save, "text-ok", "save-all");
    expect(container.querySelector("header")?.contains(saves[0] ?? null)).toBe(true);
    await enterId(container);
    await act(async () => saves[0]?.click());
    await act(async () => { await Bun.sleep(20); });
    expect(saves.every((save) => save.disabled)).toBe(true);
    expect(buttons(container, "Saving…")).toHaveLength(2);
    for (const save of saves) expectIconAction(save, "text-ok", "loader-circle");
    expect(writes).toEqual([config.kind === "pipelines" ? { raw: config.template.raw } : { value: config.template.value }]);
    await act(async () => { finish?.(); });
    await act(async () => { await Bun.sleep(20); });
    expect(saved).toEqual(["example"]);
    expect(saves.every((save) => !save.disabled)).toBe(true);
  });
}

test("raw editor typing does not rebuild graph and test panels and saves the latest draft", async () => {
  const writes: unknown[] = [];
  setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
    if (init?.method !== "PUT") return Response.json({});
    writes.push(JSON.parse(String(init.body)));
    return Response.json({ id: "fixture", scope: "user", reloadProblems: [] });
  }));
  const entry: EntryDetail = {
    id: "fixture", source: "user", origin: null, enabled: true, path: "/fixture.yaml",
    value: {}, doc: null, files: { "/fixture.yaml": "steps: {}\n" }, problems: [], warnings: [],
  };
  let graphs = 0;
  let tests = 0;
  const container = await render(<RegistryEditor kind="pipelines" noun="pipeline" entry={entry} fields={null}
    template={pipelinesConfig.template} above={() => { graphs += 1; return <div>Graph fixture</div>; }}
    below={() => { tests += 1; return <div>Test fixture</div>; }}
    onSaved={() => undefined} onDeleted={() => undefined} />);
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing raw editor");
  const counts = { graphs, tests };
  await act(async () => {
    for (const value of ["s", "st", "steps: { task: {} }\n"]) {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, value);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  expect({ graphs, tests }).toEqual(counts);
  expect(area.value).toBe("steps: { task: {} }\n");
  await act(async () => buttons(container, "Save")[0]?.click());
  await act(async () => { await Bun.sleep(20); });
  expect(writes).toEqual([{ raw: "steps: { task: {} }\n" }]);
});
