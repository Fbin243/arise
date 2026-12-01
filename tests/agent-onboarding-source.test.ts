import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  api,
  cliStatus,
  onboardingConfig,
  onboardingPipeline,
  ready,
  startOnboarding,
  stopOnboarding,
  type OnboardingFixture,
} from "./fixtures/agent-onboarding.js";

const fixtures: OnboardingFixture[] = [];

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await stopOnboarding(fixture);
}, 10000);

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected a JSON object");
  return Object.fromEntries(Object.entries(value));
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return record(await response.json());
}

async function complete(fixture: OnboardingFixture, id: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const response = await api(fixture, `/quests/${id}`);
    expect(response.status).toBe(200);
    const detail = await json(response);
    if (detail["stage"] === "done" && detail["status"] === "cleared") return detail;
    if (detail["status"] === "terminated") throw new Error("facts-only onboarding quest failed");
    await Bun.sleep(50);
  }
  throw new Error("facts-only onboarding quest exceeded completion deadline");
}

async function savePipeline(fixture: OnboardingFixture) {
  const token = (await readFile(join(fixture.ariseHome, "state/api-token"), "utf8")).trim();
  return fetch(`http://127.0.0.1:${fixture.port}/api/pipelines/setup-smoke?scope=user`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ value: onboardingPipeline }),
    signal: AbortSignal.timeout(2000),
    redirect: "error",
  });
}

async function verifyIsolation(fixture: OnboardingFixture) {
  expect(await readFile(fixture.existingConfig, "utf8")).toBe(onboardingConfig);
  expect(await readFile(join(fixture.ariseHome, "config.yaml"), "utf8")).toBe(onboardingConfig);
  expect(await Bun.file(join(fixture.home, ".arise/state/api-token")).exists()).toBe(false);
  expect(fixture.port).not.toBe(7777);
  expect(fixture.webhookPort).not.toBe(7778);
  expect(fixture.port).not.toBe(fixture.webhookPort);
  const pid = await readFile(join(fixture.ariseHome, "state/daemon.pid"), "utf8");
  expect(pid.trim()).toBe(String(fixture.child.pid));
}

test("source CLI daemon onboards an authenticated facts-only quest without provider or real home access", async () => {
  const fixture = await startOnboarding();
  fixtures.push(fixture);
  await ready(fixture);
  expect(
    (await fetch(`http://127.0.0.1:${fixture.port}/api/status`, { signal: AbortSignal.timeout(2000), redirect: "error" })).status,
  ).toBe(401);
  const status = await cliStatus(fixture);
  expect(status.code).toBe(0);
  expect(status.body).toMatchObject({ data: { ok: true, stop: false } });
  expect(status.stdout.trim().split("\n")).toHaveLength(1);
  expect(status.stderr).toBe("");
  const written = await savePipeline(fixture);
  expect(await json(written)).toMatchObject({ ok: true });
  expect(written.status).toBe(200);
  const saved = await json(await api(fixture, "/pipelines/setup-smoke"));
  expect(saved).toMatchObject({ id: "setup-smoke", value: onboardingPipeline });
  const validation = await json(await api(fixture, "/registry/validate", { scope: "user" }));
  expect(validation).toMatchObject({ ok: true, problems: [] });
  const request = {
    text: "Verify local setup",
    source: "cli",
    pipeline: "setup-smoke",
    mode: "autonomous",
    facts: { "onboarding.input": "fixture-only" },
    labels: { acceptance: "source-onboarding" },
    actor: "isolated-fixture",
    body: { example: true },
    headers: { "x-fixture": "offline" },
    query: { sample: "one" },
    key: `source-onboarding-${crypto.randomUUID()}`,
  };
  const submitted = await api(fixture, "/requests", request);
  expect(submitted.status).toBe(201);
  const accepted = await json(submitted);
  const id = accepted["id"];
  if (typeof id !== "string" || id.length < 16) throw new Error("missing exact quest identity");
  const repeated = await api(fixture, "/requests", request);
  expect(repeated.status).toBe(200);
  expect(await json(repeated)).toMatchObject({ id, pipeline: "setup-smoke" });
  const detail = await complete(fixture, id);
  expect(detail).toMatchObject({
    id,
    pipeline: "setup-smoke",
    repoId: null,
    facts: {
      "setup.verified": true,
      "setup.message": "Local deterministic smoke completed.",
      "onboarding.input": "fixture-only",
    },
    labels: { acceptance: "source-onboarding" },
    route: { by: "explicit" },
    sessions: [],
    costUsd: 0,
  });
  expect(detail["steps"]).toEqual(expect.arrayContaining([expect.objectContaining({ id: "record", status: "success" })]));
  const timeline = await json(await api(fixture, `/quests/${id}/timeline`));
  expect(timeline["transitions"]).toEqual(expect.arrayContaining([expect.objectContaining({ stepId: "record" })]));
  const activity: unknown = await (await api(fixture, `/quests/${id}/activity?limit=2`)).json();
  expect(Array.isArray(activity)).toBe(true);
  if (!Array.isArray(activity)) throw new Error("expected bounded activity");
  expect(activity.length).toBeLessThanOrEqual(2);
  const forms = await api(fixture, `/quests/${id}/sessions/fixture-missing/forms`);
  expect(forms.status).toBe(502);
  expect(await json(forms)).toEqual({ error: "Unable to load runtime questions" });
  await verifyIsolation(fixture);
  const pidRemoved = await stopOnboarding(fixture);
  expect(fixture.child.exitCode).toBe(0);
  expect(pidRemoved).toBe(true);
  fixtures.splice(fixtures.indexOf(fixture), 1);
}, 30000);

test("source liveness stays distinct from unavailable runtime and request rejection diagnostics", async () => {
  const fixture = await startOnboarding();
  fixtures.push(fixture);
  await ready(fixture);
  const doctor = await json(await api(fixture, "/health/doctor"));
  expect(doctor["checks"]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "daemon", status: "ok" }),
      expect.objectContaining({ id: "runtime", status: "warn", detail: expect.stringContaining("managed OpenCode 2.3.2 is missing") }),
    ]),
  );
  const integrations = await json(await api(fixture, "/integrations"));
  expect(integrations["items"]).toEqual(
    expect.arrayContaining(
      ["github", "telegram", "router", "code", "repo"].map((id) => expect.objectContaining({ id, enabled: false, running: false })),
    ),
  );
  const missing = await api(fixture, "/requests", { text: "No pipeline", source: "onboarding", pipeline: "not-installed" });
  expect(missing.status).toBe(422);
  expect(await json(missing)).toMatchObject({ error: expect.any(String), suggestions: expect.any(Array), problems: expect.any(Array) });
  const malformed = await api(fixture, "/requests", { source: "onboarding" });
  expect(malformed.status).toBe(400);
  expect(await json(malformed)).toMatchObject({ error: expect.any(String) });
  const logs = await json(await api(fixture, "/logs?tail=3"));
  const entries = logs["entries"];
  if (!Array.isArray(entries)) throw new Error("missing bounded log entries");
  expect(entries.length).toBeLessThanOrEqual(3);
  expect(entries.length).toBeGreaterThan(0);
  const token = (await readFile(join(fixture.ariseHome, "state/api-token"), "utf8")).trim();
  expect(JSON.stringify(logs).includes(token)).toBe(false);
  const status = await cliStatus(fixture);
  expect(`${status.stdout}${status.stderr}`.includes(token)).toBe(false);
  await verifyIsolation(fixture);
}, 30000);
