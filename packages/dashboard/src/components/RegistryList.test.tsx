import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { setHttpClient, type EntryView } from "../api";
import { SkillsPage } from "../pages/RegistryPages";
import { RegistryList } from "./RegistryList";
import { registryTestDom } from "./registry-test-dom";

const { window, render } = await registryTestDom();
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
  await act(async () => container.querySelector<HTMLElement>('[role="button"][aria-label="Next page"]')?.click());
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
