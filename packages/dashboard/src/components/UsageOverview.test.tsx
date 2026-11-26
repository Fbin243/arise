import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProviderProfile } from "../api";
import { UsageOverview } from "./UsageOverview";

function profile(id: string, usage: ProviderProfile["usage"]["status"], active = false, needsAuth = false): ProviderProfile {
  return { id, provider: "openai", label: id, method: "oauth", active, needsAuth,
    usage: { status: usage, windows: [], checkedAt: 1 } };
}

test("overview separates totals into primary cards and highlights unknown quota without alarming zero counts", async () => {
  const window = new Window();
  try {
    window.document.body.innerHTML = renderToStaticMarkup(<UsageOverview providers={2}
      profiles={[profile("a", "available", true), profile("b", "unavailable", true), profile("c", "unavailable")]} />);
    const overview = window.document.querySelector('[aria-label="Usage overview"]');
    expect([...window.document.querySelectorAll("dt")].map((item) => item.textContent)).toEqual(["Providers", "Profiles", "Active"]);
    expect([...window.document.querySelectorAll("dd")].map((item) => item.textContent)).toEqual(["2", "3", "2"]);
    expect(overview?.querySelector("dl")?.className).toContain("grid-cols-3");
    expect(overview?.querySelectorAll("dl .text-accent")).toHaveLength(2);
    expect(overview?.querySelector("dl .text-ok")?.textContent).toContain("Active");
    const unknown = overview?.querySelector('[data-count="2"]');
    expect(unknown?.textContent).toBe("2Quota unknown");
    expect(unknown?.className).toContain("text-warn");
    expect(unknown?.getAttribute("title")).toContain("does not mean the quota is exhausted");
    for (const status of overview?.querySelectorAll('[data-count="0"]') ?? []) {
      expect(status.className).toContain("text-dim");
      expect(status.className).not.toContain("text-bad");
    }
    expect(overview?.querySelectorAll("svg")).toHaveLength(6);
  } finally {
    await window.happyDOM.close();
  }
});

test("nonzero exhaustion and sign-in issues receive danger colors while empty totals remain explicit", async () => {
  const window = new Window();
  try {
    window.document.body.innerHTML = renderToStaticMarkup(<UsageOverview providers={1}
      profiles={[profile("blocked", "exhausted", false, true)]} />);
    const warnings = window.document.querySelectorAll(".text-bad");
    expect([...warnings].map((item) => item.textContent)).toEqual(["1Exhausted", "1Need sign-in"]);
    expect(window.document.querySelector('[data-count="0"]')?.textContent).toBe("0Quota unknown");
    window.document.body.innerHTML = renderToStaticMarkup(<UsageOverview providers={0} profiles={[]} />);
    expect([...window.document.querySelectorAll("dd")].map((item) => item.textContent)).toEqual(["0", "0", "0"]);
    expect(window.document.querySelectorAll(".text-bad, .text-warn")).toHaveLength(0);
  } finally {
    await window.happyDOM.close();
  }
});
