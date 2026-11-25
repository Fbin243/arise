import { expect, it } from "bun:test";
import { setup } from "./automation-support.js";
import { handleHook } from "./webhook-router.js";

const CHAT = "id: triage\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n";

const files = {
  "config.yaml": [
    "configVersion: 1",
    "model: test/default",
    "routes:",
    "  - id: teams-support",
    '    match: { source: "webhook:teams", labels.teamsChannel: "19:abc" }',
    "    pipeline: triage",
    "  - else: reject",
    "",
  ].join("\n"),
  "pipelines/triage.yaml": CHAT,
  "webhooks/teams.yaml": [
    "verify:",
    "  token: { secret: TEAMS_HOOK_TOKEN, header: x-arise-token }",
    "then:",
    "  - uses: pipeline.start",
    "    with:",
    '      prompt: "{{ event.body.text }}"',
    "      labels:",
    '        teamsChannel: "{{ event.body.channelId }}"',
    "      facts:",
    '        teams.user: "{{ event.body.from }}"',
    "",
  ].join("\n"),
};

process.env["TEAMS_HOOK_TOKEN"] = "teams-secret";

const post = (engine: ReturnType<typeof setup>["engine"], headers: Record<string, string>, body: unknown) =>
  handleHook(engine, "teams", { headers, raw: JSON.stringify(body), wait: true });

it("routes a verified Teams webhook through routes to a quest and rejects other channels", async () => {
  const { engine } = setup(files);
  const message = { text: "printer is down", channelId: "19:abc", from: "ana" };
  expect((await post(engine, {}, message)).status).toBe(401);
  expect((await post(engine, { "x-arise-token": "wrong" }, message)).status).toBe(401);
  expect(engine.store.quests.all()).toHaveLength(0);
  expect(await post(engine, { "x-arise-token": "teams-secret" }, message)).toMatchObject({ status: 200, outcome: "ok" });
  const [quest] = engine.store.quests.all();
  expect(quest).toMatchObject({ pipeline: "triage", prompt: "printer is down" });
  expect(engine.store.labels.all(quest?.id ?? "")).toEqual({ teamsChannel: "19:abc" });
  expect(engine.store.facts.all(quest?.id ?? "")).toMatchObject({
    "teams.user": "ana",
    route: { by: "static", rule: "teams-support" },
  });
  const [received] = engine.store.events.bus(["request.received"], 0);
  expect(received?.payload).toMatchObject({ source: "webhook:teams", mode: "autonomous", text: "printer is down" });
  const other = await post(engine, { "x-arise-token": "teams-secret" }, { ...message, channelId: "19:other" });
  expect(other).toMatchObject({ outcome: "error", body: expect.stringContaining("no matching route") });
  expect(engine.store.quests.all()).toHaveLength(1);
  expect(engine.store.events.bus(["request.rejected"], 0)).toHaveLength(1);
});
