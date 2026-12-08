import { expect, test } from "bun:test";
import { act } from "react";
import { registryTestDom } from "../components/registry-test-dom";
import { clickDecision, decisionButton, decisionView, quest, runningStep } from "./quest-detail-fixture";

await registryTestDom();

test("step focus scopes a large transcript and events, then restores the quest-wide view", async () => {
  const agent = { ...runningStep("builder", 1), id: "build", sessionIds: ["session"] };
  const script = { ...runningStep("builder", 2), id: "verify", kind: "script", bot: null, detail: "Verification passed" };
  const { host, close } = await decisionView({
    ...quest, needsHumanReason: null, steps: [agent, script],
    events: [{ id: "a", kind: "stage", detail: "build", ts: 1 }, { id: "b", kind: "stage", detail: "verify", ts: 2 }],
  }, async () => Response.json({ ok: true }));
  const pick = async (name: string) => {
    const selector = `button[aria-label="${name}: running"]`;
    const deadline = performance.now() + 3000;
    while (host.querySelector(selector) === null && performance.now() < deadline) {
      await act(async () => { await Bun.sleep(25); });
    }
    const control = host.querySelector<HTMLButtonElement>(selector);
    if (control === null) throw new Error(`Missing step ${name}`);
    return clickDecision(control);
  };
  try {
    await pick("build");
    expect(host.textContent).toContain("Focused on");
    expect(host.querySelectorAll("[data-log-session=session]").length).toBeGreaterThan(0);
    expect(host.querySelectorAll("[data-log-entry]").length).toBeLessThan(2000);
    expect(host.textContent).toContain("Events · build");
    await pick("verify");
    expect(host.textContent).toContain("Verification passed");
    expect(host.textContent).toContain("This step runs no agent");
    expect(host.querySelectorAll("[data-log-session]")).toHaveLength(0);
    expect(host.textContent).toContain("Events · verify");
    await clickDecision(decisionButton(host, "Show all"));
    expect(host.textContent).not.toContain("Focused on");
    expect(host.querySelectorAll("[data-log-session=session]").length).toBeGreaterThan(0);
    await pick("verify");
    await pick("verify");
    expect(host.textContent).not.toContain("Focused on");
  } finally {
    await close();
  }
});
