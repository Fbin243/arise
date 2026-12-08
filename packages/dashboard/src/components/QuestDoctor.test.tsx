import { afterAll, afterEach, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { setHttpClient } from "../api";
import { quest } from "../pages/quest-detail-fixture";
import { QuestDoctor } from "./QuestDoctor";

const window = new Window({ url: "http://doctor.test/#/quests/q" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  setHttpClient(createApiClient("http://localhost"));
});
afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

test("doctor mode stays idle when inactive, shows bounded evidence as chat and submits an exact approved solution", async () => {
  const calls: Request[] = [];
  const report = {
    id: "doctor-child", status: "awaiting_approval",
    report: { health: "stuck", root_cause: "Missing sign-off", evidence: ["event:e1"], solutions: [{ id: "s1", summary: "Ask the human", risk: "none", actions: [] }] },
  };
  setHttpClient(createApiClient("http://doctor.test", async (input, init) => {
    const request = new Request(input, init);
    calls.push(request);
    if (request.method === "GET") return Response.json([report]);
    if (request.url.endsWith("/decide")) return Response.json({ ok: true });
    return Response.json({ id: "doctor-child" });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => { root.unmount(); host.remove(); client.clear(); };
  const large = { ...quest, events: Array.from({ length: 10000 }, (_, index) => ({ id: `${index}`, kind: "activity", detail: "not rendered", ts: index })) };
  const render = (active: boolean) => root.render(<QueryClientProvider client={client}><QuestDoctor quest={large} active={active} /></QueryClientProvider>);
  await act(async () => render(false));
  expect(calls).toHaveLength(0);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
    if (!button) throw new Error(`Missing ${label}`);
    await act(async () => { button.click(); await Bun.sleep(20); });
  };
  await click("Diagnose");
  expect(calls.map((r) => r.method)).toEqual(["POST"]);
  await act(async () => { render(true); await Bun.sleep(20); });
  await act(async () => { await Bun.sleep(20); });
  expect(host.querySelector('ol[aria-label="Doctor messages"] > li[data-side="agent"]')?.textContent).toContain("Missing sign-off");
  expect(host.textContent).toContain("event:e1");
  expect(host.textContent).not.toContain("not rendered");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("#/quests/doctor-child");
  await click("Approve s1");
  const decision = calls.find((r) => r.url.endsWith("/decide"));
  expect(await decision?.json()).toEqual({ child: "doctor-child", solution: "s1" });
  const input = host.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(input, "check CI first");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Feedback / re-diagnose");
  const feedback = calls.filter((r) => r.url.endsWith("/decide")).at(-1);
  expect(await feedback?.json()).toEqual({ child: "doctor-child", feedback: "check CI first" });
});
