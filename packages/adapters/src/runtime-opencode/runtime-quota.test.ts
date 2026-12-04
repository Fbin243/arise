import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import { createEventStream } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { fakeHost, req } from "./runtime-fixture.js";
import { createOpenCodeRuntime } from "./runtime.js";

type RemoteEvent = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;

interface QuotaScenario {
  events: number;
  failed: number;
  switchTo: (report: number) => string | undefined;
  model?: string;
  error?: { type: string; message: string; status?: number; response?: { body: string } };
}

async function quotaRun(scenario: QuotaScenario) {
  const subscribers: ReturnType<typeof createEventStream<RemoteEvent>>[] = [];
  const reports: string[] = [];
  const prompts: string[] = [];
  let signal = Promise.withResolvers<void>();
  let round = 0;
  const host = fakeHost(() => (round <= scenario.failed ? "failed" : "succeeded"));
  host.event.subscribe = (() => {
    const stream = createEventStream<RemoteEvent>();
    subscribers.push(stream);
    return stream;
  }) as Host["event"]["subscribe"];
  host.prepareProvider = async () => "profile-a";
  host.reportProviderQuota = async (provider, error, expected) => {
    reports.push(`${provider}:${expected}:${error.status}`);
    const next = scenario.switchTo(reports.length);
    signal.resolve();
    return next;
  };
  const prompt = host.sessions.prompt;
  host.sessions.prompt = async (input) => {
    prompts.push(input.text);
    return prompt(input);
  };
  host.sessions.wait = async () => {
    round += 1;
    if (round > scenario.events) return;
    signal = Promise.withResolvers<void>();
    const base = { created: 1, durable: { aggregateID: "ses-1", seq: 1, version: 1 as const } };
    const data = {
      sessionID: "ses-1",
      assistantMessageID: `msg-${round}`,
      error: scenario.error ?? { type: "provider", message: "usage_limit_reached", status: 429 },
    };
    for (const subscriber of subscribers) {
      subscriber.emit({ ...base, id: `retry-${round}`, type: "session.retry.scheduled", data: { ...data, attempt: 1, at: 1 } });
      subscriber.emit({ ...base, id: `failed-${round}`, type: "session.step.failed", data });
    }
    await signal.promise;
  };
  const activity: string[] = [];
  const runtime = await createOpenCodeRuntime({ host, onActivity: (line) => activity.push(line.text) });
  const result = await collectAgentRun(runtime, { ...req, model: scenario.model ?? req.model }).then(
    (value) => value,
    (error: unknown) => error,
  );
  for (const subscriber of subscribers) subscriber.close();
  await runtime.close();
  return { result, reports, prompts, activity };
}

test("a quota failure with a switched credential re-prompts the same session once and finishes", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-b" });
  expect(run.result).toMatchObject({ text: "hello from oc", sessionId: "ses-1" });
  expect(run.reports).toEqual(["test:profile-a:429"]);
  expect(run.prompts).toHaveLength(2);
  expect(run.prompts[0]).toBe("hi");
  expect(run.prompts[1]).toContain("continue from where you stopped");
  expect(run.activity.filter((text) => text.startsWith("Usage limit"))).toEqual(["Usage limit reached; switched account and continuing."]);
});

test("an OpenCode provider.quota failure with the status only in the body still switches and continues", async () => {
  const body = JSON.stringify({ type: "error", error: { type: "usage_limit_reached" }, status_code: 429 });
  const error = { type: "provider.quota", message: "The usage limit has been reached", response: { body } };
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-b", error });
  expect(run.result).toMatchObject({ text: "hello from oc", sessionId: "ses-1" });
  expect(run.reports).toEqual(["test:profile-a:undefined"]);
  expect(run.prompts).toHaveLength(2);
});

test("a quota failure without a switch fails the run and replays nothing", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => undefined });
  expect(run.result).toBeInstanceOf(Error);
  expect(String(run.result)).toContain("writer failed");
  expect(run.reports).toEqual(["test:profile-a:429"]);
  expect(run.prompts).toEqual(["hi"]);
  expect(run.activity.filter((text) => text.startsWith("Usage limit"))).toEqual([]);
});

test("native Claude quota fails closed even if a host claims another account was selected", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-b", model: "claude-agent/same-model" });
  expect(run.result).toBeInstanceOf(Error);
  expect(run.reports).toEqual(["claude-agent:profile-a:429"]);
  expect(run.prompts).toEqual(["hi"]);
  expect(run.activity.filter((text) => text.startsWith("Usage limit"))).toEqual([]);
});

test("a switch while the session recovered by itself does not re-prompt", async () => {
  const run = await quotaRun({ events: 1, failed: 0, switchTo: () => "profile-b" });
  expect(run.result).toMatchObject({ text: "hello from oc" });
  expect(run.prompts).toEqual(["hi"]);
});

test("each continuation reports against the credential that just failed and the loop is bounded", async () => {
  const run = await quotaRun({ events: 20, failed: 20, switchTo: (n) => `profile-${n}` });
  expect(run.result).toBeInstanceOf(Error);
  expect(run.prompts).toHaveLength(9);
  expect(run.reports.slice(0, 3)).toEqual(["test:profile-a:429", "test:profile-1:429", "test:profile-2:429"]);
  expect(run.reports).toHaveLength(9);
});

test("a report naming the credential already in use does not continue", async () => {
  const run = await quotaRun({ events: 1, failed: 1, switchTo: () => "profile-a" });
  expect(run.result).toBeInstanceOf(Error);
  expect(run.prompts).toEqual(["hi"]);
});
