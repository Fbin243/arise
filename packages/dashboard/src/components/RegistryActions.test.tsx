import { afterAll, afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { Window } from "happy-dom";
import { act, type ReactNode, useState } from "react";
import { api, setHttpClient, type EntryDetail, type EntryView } from "../api";
import { RefreshBoundary, useLiveQuery } from "../refresh-guard";
import { RefreshScheduler } from "../live-scheduler";
import { changeMatcher } from "../live-changes";
import { CronPage } from "../pages/CronPage";
import { agentsConfig, channelsConfig, cronConfig, mcpsConfig, pipelinesConfig, skillsConfig, toolsConfig, webhooksConfig } from "../pages/registry-configs";
import { PipelineGraph } from "../pages/PipelinePanels";
import { AgentsPage, SkillsPage } from "../pages/RegistryPages";
import { WebhooksPage } from "../pages/WebhooksPage";
import { ScopeProvider, useScope } from "../scope";
import { RegistryEditor } from "./RegistryEditor";
import { RegistryList } from "./RegistryList";
import { ChannelTestPanel } from "./TestPanels";
import { ToastProvider } from "./Toast";

const window = new Window({ url: "http://registry.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event,
  Element: window.Element, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
  Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true,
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

async function render(children: ReactNode) {
  return (await mount(children)).container;
}

async function mount(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
  await act(async () => { await Bun.sleep(20); });
  return { container, client };
}

function buttons(container: ParentNode, label: string) {
  return [...container.querySelectorAll("button")].filter((node) => node.textContent === label);
}

function editorActions(container: ParentNode, noun: string) {
  const editor = container.querySelector(`[aria-label="${noun} editor"]`);
  const header = editor?.querySelector("header");
  if (!editor || !header) throw new Error(`Missing ${noun} editor header`);
  expect(["Save", "Validate"].map((label) => [buttons(editor, label).length, buttons(header, label).length])).toEqual([[1, 1], [1, 1]]);
  const [save] = buttons(header, "Save");
  const [validate] = buttons(header, "Validate");
  if (!save || !validate) throw new Error(`Missing ${noun} editor actions`);
  return { save, validate, header };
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

function editText(area: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, value);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

async function settle() {
  await act(async () => { await Bun.sleep(20); });
}

const longDescription = `A multiline skill description\n${"unbroken".repeat(80)}\nfindable-tail-marker`;
const skillsFixture: EntryView[] = Array.from({ length: 43 }, (_, index) => ({
  id: `skill-${String(index + 1)}`, source: "user", enabled: index !== 0, origin: null,
  path: `/skills/skill-${String(index + 1)}/SKILL.md`,
  problems: index === 0 ? ["Invalid skill"] : [], warnings: [],
  value: { description: index === 0 ? longDescription : "Short description" },
}));

async function renderSkills(pageSize: string) {
  setHttpClient(createApiClient("http://registry.test", async (input) => {
    if (new URL(String(input)).pathname === "/api/skills") return Response.json({ items: skillsFixture });
    return new Response(null, { status: 404 });
  }));
  window.localStorage.setItem("arise.pageSize", pageSize);
  window.location.hash = "#/skills";
  return render(<SkillsPage route={{ tab: "skills", id: null }} />);
}

test("Skills keeps its 43-item count and State above compact results and reveals a description without opening the editor", async () => {
  const container = await renderSkills("50");
  const rows = container.querySelectorAll<HTMLButtonElement>("[data-nav-item]");
  expect(rows).toHaveLength(43);
  const row = rows[0];
  const preview = [...(row?.querySelectorAll(".font-mono.truncate") ?? [])].find((node) => node.textContent === longDescription);
  expect(preview?.classList.contains("truncate")).toBe(true);
  expect(preview?.classList.contains("min-w-0")).toBe(true);
  expect(preview?.hasAttribute("title")).toBe(false);
  expect(preview?.getAttribute("aria-hidden")).toBe("true");
  expect(document.getElementById(row?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("skill-1userdisabled");
  expect(document.getElementById(row?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("1 problem(s)");

  const results = row?.closest(".overflow-y-auto");
  const state = container.querySelector('[aria-label="State"]');
  const count = [...container.querySelectorAll('[role="status"]')].find((node) => node.textContent === "43 total");
  expect(results?.className).toContain("max-h-");
  expect(state?.closest(".overflow-y-auto")).toBeNull();
  expect(count?.closest(".overflow-y-auto")).toBeNull();
  expect(count?.parentElement?.contains(state)).toBe(true);
  expect(count?.parentElement?.nextElementSibling).toBe(results);

  const disclosure = container.querySelector<HTMLButtonElement>('button[aria-label="Description for skill-1"]');
  expect(disclosure?.previousElementSibling).toBe(row);
  expect(disclosure?.tabIndex).toBe(0);
  expect(disclosure?.getAttribute("aria-expanded")).toBe("false");
  expect(results?.querySelector(".whitespace-pre-wrap")).toBeNull();
  await act(async () => disclosure?.click());
  const expanded = results?.querySelector(".whitespace-pre-wrap");
  expect(disclosure?.getAttribute("aria-expanded")).toBe("true");
  expect(disclosure?.getAttribute("aria-controls")).toBe(expanded?.id);
  expect(results?.querySelectorAll(".whitespace-pre-wrap")).toHaveLength(1);
  expect(expanded?.classList.contains("wrap-anywhere")).toBe(true);
  expect(expanded?.textContent).toBe(longDescription);
  expect(expanded?.closest('[aria-hidden="true"], [hidden]')).toBeNull();
  expect(preview?.getAttribute("aria-hidden")).toBe("true");
  expect(window.location.hash).toBe("#/skills");
  await act(async () => disclosure?.click());
  expect(disclosure?.getAttribute("aria-expanded")).toBe("false");
  expect(expanded?.isConnected).toBe(false);
  expect(window.location.hash).toBe("#/skills");

  await act(async () => row?.click());
  expect(window.location.hash).toBe("#/skills/skill-1");
});

test("Skills preserves paging, State filtering and search beyond the truncated preview", async () => {
  const container = await renderSkills("25");
  const state = container.querySelector<HTMLButtonElement>('button[aria-label="State"]');
  expect(container.querySelectorAll("[data-nav-item]")).toHaveLength(25);
  const results = container.querySelector<HTMLElement>(".overflow-y-auto");
  if (!results) throw new Error("Missing Skills results");
  results.scrollTop = 600;
  expect(results.scrollTop).toBe(600);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')?.click());
  expect(container.querySelectorAll("[data-nav-item]")).toHaveLength(18);
  expect(results.querySelector("[data-nav-item]")?.getAttribute("data-nav-item")).toBe("skill-26");
  expect(results.scrollTop).toBe(0);
  expect(container.textContent).toContain("43 total");
  await act(async () => state?.click());
  const option = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent?.endsWith(label));
  await act(async () => option("Disabled")?.click());
  expect(container.querySelectorAll("[data-nav-item]")).toHaveLength(1);
  expect(container.querySelector("[data-nav-item]")?.getAttribute("data-nav-item")).toBe("skill-1");
  expect(container.textContent).toContain("1 of 43");
  await act(async () => state?.click());
  await act(async () => option("All")?.click());
  expect(container.querySelectorAll("[data-nav-item]")).toHaveLength(25);
  const input = container.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, "findable-tail-marker");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.querySelectorAll("[data-nav-item]")).toHaveLength(1);
  expect(container.querySelector("[data-nav-item]")?.getAttribute("data-nav-item")).toBe("skill-1");
  expect(container.textContent).toContain("1 of 43");
  expect(container.querySelector('[aria-label="Description for skill-1"]')?.getAttribute("aria-expanded")).toBe("false");
  expect(window.localStorage.getItem("arise.pageSize")).toBe("25");
});

test("non-compact registries retain row padding, the description tooltip and unbounded results", async () => {
  const container = await render(<RegistryList title="Agents" noun="agent" items={skillsFixture.slice(0, 1)}
    loading={false} selected={null} describe={() => "Helper · example/model"} onSelect={() => undefined}
    onNew={() => undefined} />);
  const row = container.querySelector("[data-nav-item]");
  expect(row?.classList.contains("py-2.5")).toBe(true);
  expect(row?.hasAttribute("aria-labelledby")).toBe(false);
  expect(row?.querySelector('[title="Helper · example/model"]')?.textContent).toBe("Helper · example/model");
  expect(row?.querySelector('[title="Helper · example/model"]')?.hasAttribute("aria-hidden")).toBe(false);
  expect(row?.closest(".overflow-y-auto")).toBeNull();
  expect(container.querySelector('button[aria-label^="Description for"]')).toBeNull();
});

function detail(id: string, raw: string): EntryDetail {
  return { id, source: "user", origin: null, enabled: true, path: "/fixture.yaml",
    value: {}, doc: null, files: { "/fixture.yaml": raw }, problems: [], warnings: [] };
}

for (const config of [pipelinesConfig, agentsConfig]) {
  test(`${config.noun} has one Save and Validate in its header and saves the draft`, async () => {
    const writes: unknown[] = [];
    const saved: string[] = [];
    let finish: (() => void) | undefined;
    setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
      if (init?.method !== "PUT") return Response.json({});
      writes.push(JSON.parse(String(init.body)));
      await new Promise<void>((resolve) => { finish = resolve; });
      return Response.json({ id: "example", scope: "user", reloadProblems: [], entry: detail("example", config.template.raw) });
    }));
    const container = await render(<RegistryEditor kind={config.kind} noun={config.noun} entry={null} fields={config.fields}
      template={config.template} onSaved={(id) => saved.push(id)} onDeleted={() => undefined} />);
    const { save } = editorActions(container, config.noun);
    expectIconAction(save, "text-ok", "save-all");
    await enterId(container);
    await act(async () => save?.click());
    await act(async () => { await Bun.sleep(20); });
    expect(save?.disabled).toBe(true);
    expectIconAction(save, "text-ok", "loader-circle");
    expect(writes).toEqual([config.kind === "pipelines" ? { raw: config.template.raw } : { value: config.template.value }]);
    await act(async () => { finish?.(); });
    await act(async () => { await Bun.sleep(20); });
    expect(saved).toEqual(["example"]);
    expect(save?.disabled).toBe(false);
  });
}

test("raw editor typing does not rebuild graph and test panels and saves the latest draft", async () => {
  const writes: unknown[] = [];
  setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
    if (init?.method !== "PUT") return Response.json({});
    writes.push(JSON.parse(String(init.body)));
    const { raw: savedRaw } = JSON.parse(String(init.body));
    return Response.json({ id: "fixture", scope: "user", reloadProblems: [], entry: detail("fixture", savedRaw) });
  }));
  const steps = Array.from({ length: 1_000 }, (_, index) => `step-${String(index)}`);
  const raw = `steps:\n${steps.map((id) => `  - id: ${id}\n    uses: event.emit`).join("\n")}\n`;
  const entry = fixture("fixture", raw);
  let graphs = 0;
  let tests = 0;
  const container = await render(<RegistryEditor kind="pipelines" noun="pipeline" entry={entry} fields={null}
    template={pipelinesConfig.template} above={() => { graphs += 1; return <div data-graph="">{steps.map((id) => <span key={id}>{id}</span>)}</div>; }}
    below={() => { tests += 1; return <div data-tests="">{steps.map((id) => <span key={id}>{id}</span>)}</div>; }}
    onSaved={() => undefined} onDeleted={() => undefined} />);
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing raw editor");
  expect(container.querySelectorAll("[data-graph] span, [data-tests] span")).toHaveLength(2_000);
  const counts = { graphs, tests };
  const latest = `${raw}description: latest draft\n`;
  for (const value of [`${raw}d`, `${raw}de`, latest]) await act(async () => editText(area, value));
  expect({ graphs, tests }).toEqual(counts);
  expect(area.value).toBe(latest);
  await act(async () => buttons(container, "Save")[0]?.click());
  await act(async () => { await Bun.sleep(20); });
  expect(writes).toEqual([{ raw: latest }]);
});

function fixture(id: string, raw: string): EntryDetail {
  return {
    id, source: "user", origin: null, enabled: true, path: `/${id}.yaml`,
    value: {}, doc: null, files: { [`/${id}.yaml`]: raw }, problems: [], warnings: [],
  };
}

test.each([
  { config: cronConfig, id: "daily", page: <CronPage route={{ tab: "cron", id: "daily" }} />, endpoint: "test", body: {}, detail: "Next runs" },
  { config: webhooksConfig, id: "incoming", page: <WebhooksPage route={{ tab: "webhooks", id: "incoming" }} />, endpoint: "validate", body: null, detail: "Missing parser" },
])("$config.tab detail route has one Save and one Validate in the editor header", async ({ config, id, page, endpoint, body, detail }) => {
  const calls: { path: string; method: string; body: unknown }[] = [];
  const entryPath = `/api/${config.kind}/${id}`;
  const next = Date.UTC(2026, 11, 3, 18);
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === entryPath && init?.method === "GET") return Response.json(fixture(id, config.template.raw));
    if (init?.method === "GET") return Response.json({});
    calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.includes("/webhooks/")) return Response.json({ ok: false, problems: ["Missing parser"] });
    return Response.json({ ok: true, problems: [], nextRuns: [next] });
  }));
  const container = await render(page);
  const { save, validate, header } = editorActions(container, config.noun);
  expect(buttons(container, "Save")).toEqual([save]);
  expect(buttons(container, "Validate")).toEqual([validate]);
  await act(async () => validate?.click());
  expect(header.querySelector('[role="status"]')?.textContent).toContain("Saved entry");
  expect(header.textContent).toContain(detail);
  expect(calls).toEqual([{ path: `${entryPath}/${endpoint}`, method: "POST", body }]);
});

test("channel header validation never sends a notification", async () => {
  const calls: unknown[] = [];
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    if (init?.method !== "GET") calls.push([init?.method, new URL(String(input)).pathname, JSON.parse(String(init?.body))]);
    return Response.json({ ok: true, problems: [] });
  }));
  const { kind, noun, fields, template } = channelsConfig;
  const container = await render(<RegistryEditor kind={kind} noun={noun} entry={fixture(noun, template.raw)}
    fields={fields} template={template} below={(entry) => <ChannelTestPanel entry={entry} />}
    onSaved={() => undefined} onDeleted={() => undefined} />);
  const { validate, header } = editorActions(container, noun);
  await act(async () => validate?.click());
  expect(header.textContent).toContain("Saved entry: Passed validation");
  expect(calls).toEqual([["POST", "/api/channels/channel/test", { send: false }]]);
  expect(buttons(container, "Send test notification")).toHaveLength(1);
});

test("pristine skill has a saved check; raw draft checks only its frontmatter and body", async () => {
  const calls: string[] = [];
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    if (init?.method === "POST") calls.push(new URL(String(input)).pathname);
    return Response.json({ ok: true, bodyChars: 12, problems: [] });
  }));
  const { kind, noun, fields, template } = skillsConfig;
  const container = await render(<RegistryEditor kind={kind} noun={noun} fields={fields} template={template}
    entry={fixture("skill", template.raw)} onSaved={() => undefined} onDeleted={() => undefined} />);
  const { validate, header } = editorActions(container, noun);
  await act(async () => validate?.click());
  expect(header.textContent).toContain("Saved entry: Skill body: 12 characters.");
  await act(async () => buttons(container, "Raw YAML")[0]?.click());
  const raw = container.querySelector("textarea");
  if (!raw) throw new Error("Missing skill markdown");
  await act(async () => editText(raw, "---\nname: [bad\n---\n"));
  await act(async () => validate?.click());
  await settle();
  expect(header.textContent).toContain("Draft (browser): Validation failed.");
  expect(header.textContent).toContain("Skill body is empty");
  expect(header.textContent).toContain("Flow sequence");
  await act(async () => editText(raw, "---\n\nInstructions\n"));
  await act(async () => validate?.click());
  expect(header.textContent).toContain("Draft (browser): Required input and skill body checked");
  await act(async () => editText(raw, "---\r\n[legacy, metadata]\r\n---\r\nInstructions\r\n"));
  await act(async () => validate?.click());
  await settle();
  expect(header.textContent).toContain("Draft (browser): Required input and skill body checked");
  expect(header.textContent).not.toContain("Validation failed");
  expect(calls).toEqual(["/api/skills/skill/test"]);
});

test("invalid form JSON is checked in the browser, not silently replaced with the last parsed value", async () => {
  const calls: string[] = [];
  setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
    calls.push(init?.method ?? "GET");
    return Response.json({});
  }));
  const { kind, noun, fields, template } = channelsConfig;
  const container = await render(<RegistryEditor kind={kind} noun={noun} fields={fields} template={template}
    entry={fixture("channel", template.raw)} onSaved={() => undefined} onDeleted={() => undefined} />);
  const { validate, header } = editorActions(container, noun);
  const json = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="defaults"]');
  if (!json) throw new Error("Missing JSON field");
  await act(async () => editText(json, "{"));
  await act(async () => validate?.click());
  expect(header.textContent).toContain("Draft (browser): Validation failed.");
  expect(header.textContent).toContain("defaults:");
  await act(async () => editText(json, '{"next":true}'));
  expect(header.textContent).not.toContain("Validation failed");
  await act(async () => validate?.click());
  expect(header.textContent).toContain("JSON field syntax checked");
  expect(calls).toEqual(["GET"]);
});

function ScopeSwitch() {
  const { setScope, setRepo, scope } = useScope();
  return <button type="button" onClick={() => scope.repo === null ? setRepo("project") : setScope("user")}>Switch scope</button>;
}

test("pending registry validation keeps its name and ignores a late response after a scope change", async () => {
  let finish: ((response: Response) => void) | undefined;
  const requests: unknown[] = [];
  window.localStorage.clear();
  setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
    if (init?.method !== "POST") return Response.json({});
    requests.push(JSON.parse(String(init.body)));
    if (requests.length === 1) return new Promise<Response>((resolve) => { finish = resolve; });
    return Response.json({ ok: true, problems: [] });
  }));
  const { kind, noun, fields, template } = toolsConfig;
  const container = await render(<ScopeProvider><ScopeSwitch /><RegistryEditor kind={kind} noun={noun} fields={fields} template={template}
    entry={fixture("tool", template.raw)} onSaved={() => undefined} onDeleted={() => undefined} /></ScopeProvider>);
  const { validate, header } = editorActions(container, noun);
  await act(async () => validate?.click());
  expect(validate?.textContent).toBe("Validate");
  expect(validate?.disabled).toBe(true);
  expect(header.querySelector('[role="status"]')?.textContent).toBe("Validating…");
  await act(async () => buttons(container, "Switch scope")[0]?.click());
  expect(validate?.disabled).toBe(false);
  expect(header.querySelector('[role="status"]')?.textContent).toBe("");
  await act(async () => validate?.click());
  await act(async () => finish?.(Response.json({ ok: false, problems: [{ path: "command", message: "late result" }] })));
  expect(header.textContent).toContain("Saved entry: Passed validation.");
  expect(header.textContent).not.toContain("late result");
  expect(requests).toEqual([{ path: "/tool.yaml" }, { path: "/tool.yaml" }]);
});

test("saved pipeline validation joins an in-flight graph read and refreshes that same graph", async () => {
  let finish: ((response: Response) => void) | undefined;
  const calls: string[] = [];
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    if (init?.method === "GET") return Response.json({});
    calls.push(new URL(String(input)).pathname);
    if (calls.length === 1) return new Promise<Response>((resolve) => { finish = resolve; });
    return Response.json({ ok: false, problems: ["Graph refreshed"], nodes: [], edges: [] });
  }));
  const { kind, noun, fields, template } = pipelinesConfig;
  const container = await render(<RegistryEditor kind={kind} noun={noun} fields={fields} template={template}
    entry={fixture("pipe", template.raw)} above={(entry, ctx) => <PipelineGraph entry={entry} onReveal={ctx.revealStep} />}
    onSaved={() => undefined} onDeleted={() => undefined} />);
  const { validate, header } = editorActions(container, noun);
  await act(async () => validate?.click());
  expect(calls).toEqual(["/api/pipelines/pipe/test"]);
  await act(async () => finish?.(Response.json({ ok: true, problems: [], nodes: [], edges: [] })));
  await settle();
  expect(header.textContent).toContain("Saved entry: Passed validation.");
  await act(async () => validate?.click());
  await settle();
  expect(calls).toEqual(["/api/pipelines/pipe/test", "/api/pipelines/pipe/test"]);
  expect(header.textContent).toContain("Graph refreshed");
  expect(container.querySelectorAll("li")).toHaveLength(2);
});

test("agent and MCP validation use only the read-only file check, not render or connection tests", async () => {
  const calls: unknown[] = [];
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    if (init?.method !== "GET") calls.push([init?.method, new URL(String(input)).pathname, JSON.parse(String(init?.body))]);
    return Response.json({ ok: true, problems: [] });
  }));
  const container = await render([agentsConfig, mcpsConfig].map(({ kind, noun, fields, template }) => (
    <RegistryEditor key={kind} kind={kind} noun={noun} fields={fields} template={template} entry={fixture(noun, template.raw)}
      onSaved={() => undefined} onDeleted={() => undefined} />
  )));
  for (const { noun } of [agentsConfig, mcpsConfig]) {
    await act(async () => editorActions(container, noun).validate?.click());
  }
  expect(calls).toEqual([agentsConfig, mcpsConfig].map(({ noun }) => ["POST", "/api/registry/validate", { path: `/${noun}.yaml` }]));
});

test("a config-only project agent without a backing file gets a limited browser check", async () => {
  const calls: unknown[] = [];
  window.localStorage.setItem("arise.scope", JSON.stringify({ scope: "project", repo: "project" }));
  const { noun, template } = agentsConfig;
  const entry: EntryDetail = { ...fixture("configured", template.raw), source: "project", path: "config.yaml", files: {}, value: { model: "provider/model" } };
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === "GET" && url.pathname === "/api/agents/configured") {
      calls.push([init.method, url.pathname, url.searchParams.get("repo")]);
      return Response.json(entry);
    }
    if (init?.method === "GET") return Response.json({});
    calls.push([init?.method, url.pathname]);
    return Response.json({ ok: false, problems: [{ path: "", message: "Wrong config file" }] });
  }));
  const container = await render(<ScopeProvider><AgentsPage route={{ tab: "agents", id: entry.id }} /></ScopeProvider>);
  const { validate, header } = editorActions(container, noun);
  await act(async () => validate?.click());
  expect(header.textContent).toContain("Saved entry (browser): No standalone agent file.");
  expect(header.textContent).toContain("server rules were not checked");
  expect(calls).toEqual([["GET", "/api/agents/configured", "project"]]);
  window.localStorage.clear();
});

test("editing an existing entry after a save does not leave a stale Saved status", async () => {
  const { kind, noun, fields, template } = pipelinesConfig;
  const entry = fixture("existing", template.raw);
  const writes: unknown[] = [];
  setHttpClient(createApiClient("http://registry.test", async (_input, init) => {
    if (init?.method !== "PUT") return Response.json({});
    writes.push(JSON.parse(String(init.body)));
    return Response.json({ id: entry.id, scope: "user", reloadProblems: [], entry: fixture(entry.id, "steps: []\n") });
  }));
  const container = await render(<ToastProvider><RegistryEditor kind={kind} noun={noun} fields={fields} template={template}
    entry={entry} onSaved={() => undefined} onDeleted={() => undefined} /></ToastProvider>);
  const { save, header } = editorActions(container, noun);
  const raw = container.querySelector("textarea");
  if (!raw) throw new Error("Missing pipeline YAML");
  const saved = "steps: []\n";
  const next = `${saved}description: unsaved\n`;
  await act(async () => editText(raw, saved));
  await act(async () => save?.click());
  await settle();
  expect(container.textContent).toContain("Saved existing to user");
  await act(async () => editText(raw, next));
  expect(raw.value).toBe(next);
  expect(header.querySelector('[role="status"]')?.textContent).toBe("");
  expect(writes).toEqual([{ raw: saved }]);
});

function MutableDetail() {
  const [raw, setRaw] = useState("original");
  return <>
    <RegistryEditor kind="pipelines" noun="pipeline" entry={detail("fixture", raw)} fields={null}
      template={pipelinesConfig.template} onSaved={() => undefined} onDeleted={() => undefined} />
    <button type="button" onClick={() => setRaw(`${raw}!`)}>Update source</button>
  </>;
}

test("registry details adopt pristine changes without remounting and retain a dirty raw draft", async () => {
  setHttpClient(createApiClient("http://registry.test", async () => Response.json({})));
  const container = await render(<MutableDetail />);
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing raw editor");
  await act(async () => buttons(container, "Update source")[0]?.click());
  expect(area.value).toBe("original!");
  expect(container.querySelector("textarea")).toBe(area);
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, "local");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => buttons(container, "Update source")[0]?.click());
  expect(area.value).toBe("local");
});

async function typeValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.blur();
  });
}

async function reloadDraft(container: ParentNode) {
  await act(async () => buttons(container, "Updated, reload")[0]?.click());
  expect(container.textContent).toContain("Discard unsaved changes?");
  await act(async () => {
    const confirm = [...document.querySelectorAll("button")].find((button) => button.textContent === "Discard and reload");
    expect(confirm).toBeDefined();
    confirm?.click();
    await Bun.sleep(25);
  });
}

test("dirty agent forms defer matching skill options until explicitly reloaded", async () => {
  let id = "first-skill";
  let reads = 0;
  setHttpClient(createApiClient("http://registry.test", async (input) => {
    if (new URL(String(input)).pathname !== "/api/skills") return Response.json({});
    reads++;
    return Response.json({ items: [{ id }] });
  }));
  const { container, client } = await mount(<RefreshBoundary>
    <RegistryEditor kind="agents" noun="agent" entry={detail("demo", "")} template={agentsConfig.template}
      fields={[{ key: "model", label: "Model name", kind: "text" }, { key: "skills", label: "Skills", kind: "refs", refKind: "skills" }]}
      onSaved={() => undefined} onDeleted={() => undefined} />
  </RefreshBoundary>);
  const input = container.querySelector("input");
  if (!input) throw new Error("Missing agent field");
  const scheduler = new RefreshScheduler(client, () => true);
  try {
    expect(buttons(container, id)).toHaveLength(1);
    await typeValue(input, "draft");
    id = "new-skill";
    await act(async () => scheduler.request(changeMatcher('[{"entity":"registry","kind":"skills","entity_id":"new-skill"}]')));
    expect(reads).toBe(1);
    expect(buttons(container, "first-skill")).toHaveLength(1);
    expect(buttons(container, id)).toHaveLength(0);
    await reloadDraft(container);
    expect(reads).toBe(2);
    expect(buttons(container, id)).toHaveLength(1);
    expect(buttons(container, "first-skill")).toHaveLength(0);
  } finally {
    scheduler.stop();
  }
});

function StructuredCron() {
  const query = useLiveQuery({ queryKey: ["registry", "get", "cron", "demo", null], queryFn: () => api.registryGet("cron", "demo", null) });
  return query.data && <RegistryEditor kind="cron" noun="job" entry={query.data} template={pipelinesConfig.template}
    fields={[{ key: "then", label: "Then", kind: "json" }]} onSaved={() => undefined} onDeleted={() => undefined} />;
}

for (const invalid of [true, false]) {
  test(`structured cron field ${invalid ? "protects invalid text after blur and discards it explicitly" : "adopts live pristine values in place"}`, async () => {
    let action = "first";
    let reads = 0;
    setHttpClient(createApiClient("http://registry.test", async (input) => {
      if (new URL(String(input)).pathname !== "/api/cron/demo") return Response.json({});
      reads++;
      return Response.json({ ...detail("demo", ""), doc: { then: { uses: action } } });
    }));
    const { container, client } = await mount(<RefreshBoundary><StructuredCron /></RefreshBoundary>);
    const area = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Then"]');
    if (!area) throw new Error("Missing structured field");
    expect(area.value).toContain("first");
    const scheduler = new RefreshScheduler(client, () => true);
    try {
      if (invalid) await typeValue(area, "{broken");
      action = "next";
      await act(async () => {
        scheduler.request(changeMatcher('[{"entity":"registry","kind":"cron","entity_id":"demo"}]'));
        await Bun.sleep(25);
      });
      if (invalid) {
        expect(document.activeElement).not.toBe(area);
        expect(reads).toBe(1);
        expect(area.value).toBe("{broken");
        await reloadDraft(container);
      }
      expect(reads).toBe(2);
      expect(container.querySelector('textarea[aria-label="Then"]')).toBe(area);
      expect(area.value).toContain("next");
    } finally {
      scheduler.stop();
    }
  });
}
