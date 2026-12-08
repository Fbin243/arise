import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { setHttpClient } from "../api";
import { TranscriptPanel } from "../TranscriptPanel";
import { runningStep, session } from "../pages/quest-detail-fixture";
import { registryTestDom } from "./registry-test-dom";
import { QuestTimeline } from "./QuestTimeline";

const { mount } = await registryTestDom();

test("focused logs exclude other sessions without replacing the shared transcript cache", async () => {
  const sessions = [session, { ...session, sessionId: "other", agent: "reviewer" }];
  setHttpClient(createApiClient("http://registry.test", async (input) =>
    Response.json(String(input).endsWith("/forms") ? { forms: [] } : { sessions })));
  const { container, client } = await mount(<TranscriptPanel questId="q" sessionIds={["session"]} />);
  await act(async () => { await client.refetchQueries({ queryKey: ["transcript", "q"] }); });
  expect(container.querySelectorAll("[data-log-session=session]").length).toBeGreaterThan(0);
  expect(container.querySelectorAll("[data-log-session=other]")).toHaveLength(0);
  expect(client.getQueryData(["transcript", "q"])).toMatchObject({ sessions: [{ sessionId: "session" }, { sessionId: "other" }] });
});

test("focused timeline excludes other lanes and unassigned costs", async () => {
  const transitions = ["build", "review"].map((stepId, id) => ({
    id, stepId, from: "pending", to: "running", event: "start", at: 1000, sinceStart: 0,
  }));
  const costs = [{ step: "build", usd: 1 }, { step: "review", usd: 10 }, { step: null, usd: 100 }];
  const steps = ["build", "review"].map((id) => ({ ...runningStep("builder", 1000), id }));
  setHttpClient(createApiClient("http://registry.test", async (input) => {
    const url = String(input);
    if (url.endsWith("/timeline")) return Response.json({ transitions, costs });
    if (url.endsWith("/transcript")) return Response.json({ sessions: [] });
    return Response.json({ items: [] });
  }));
  const { container, client } = await mount(<QuestTimeline questId="q" live={false} steps={steps} focus={steps[0] ?? null} />);
  await act(async () => { await client.refetchQueries({ queryKey: ["timeline", "q"] }); });
  expect(container.querySelectorAll('[aria-label="Step timeline"] li')).toHaveLength(1);
  expect(container.querySelector('[aria-label="Step timeline"]')?.textContent).toContain("build");
  expect(container.textContent).not.toContain("review");
  expect(container.textContent).toContain("$1.000");
  expect(container.textContent).not.toContain("Not assigned");
});
