import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createApiClient } from "@arise/client";
import { api, setHttpClient } from "./api";

const seen: string[] = [];
const bodies: unknown[] = [];
const putBodies: unknown[] = [];

function install(): void {
  setHttpClient(
    createApiClient("http://daemon.test", async (input, init) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url);
      seen.push(`${request.method} ${url.pathname}${url.search}`);
      if (request.method === "PUT") putBodies.push(await request.json().catch(() => undefined));
      if (request.method === "POST") bodies.push(await request.json().catch(() => undefined));
      return new Response("{}", { headers: { "content-type": "application/json" } });
    }),
  );
}

const scope = { scope: "project", repo: "r1" } as const;
const user = { scope: "user", repo: null } as const;

const CALLS: [string, () => Promise<unknown>, string][] = [
  ["transcript", () => api.transcript("q"), "GET /api/quests/q/transcript"],
  ["activity", () => api.activity("q"), "GET /api/quests/q/activity"],
  ["models", () => api.models(), "GET /api/models"],
  ["providers", () => api.providers(), "GET /api/providers"],
  ["profiles", () => api.profiles(), "GET /api/provider-profiles"],
  ["profileSettings", () => api.profileSettings(), "GET /api/provider-profiles/settings"],
  ["setProfileSettings", () => api.setProfileSettings(true), "PUT /api/provider-profiles/settings"],
  ["connectKey", () => api.connectKey("p", "k"), "POST /api/providers/p/key"],
  ["startOauth", () => api.startOauth("p", "m"), "POST /api/providers/p/oauth"],
  ["oauthStatus", () => api.oauthStatus("p", "a"), "GET /api/providers/p/oauth/a"],
  ["completeOauth", () => api.completeOauth("p", "a", "c"), "POST /api/providers/p/oauth/a/complete"],
  ["quests", () => api.quests(), "GET /api/quests"],
  ["quest", () => api.quest("q"), "GET /api/quests/q"],
  ["repos", () => api.repos(), "GET /api/repos"],
  ["health", () => api.health(), "GET /api/status"],
  ["start", () => api.start("r", "do", { pipeline: "p" }), "POST /api/requests"],
  ["routes", () => api.routes("r"), "GET /api/routes?repo=r"],
  ["testRoute", () => api.testRoute({ text: "t", source: "http" }), "POST /api/routes/test"],
  ["answer", () => api.answer("q", "t"), "POST /api/quests/q/decide"],
  ["feedback", () => api.feedback("q", "t"), "POST /api/quests/q/message"],
  ["approve", () => api.approve("q"), "POST /api/quests/q/decide"],
  ["reject", () => api.reject("q"), "POST /api/quests/q/stop"],
  ["stop", () => api.stop("q"), "POST /api/quests/q/stop"],
  ["retry", () => api.retry("q"), "POST /api/quests/q/restart"],
  ["act approve", () => api.act("q", "approve"), "POST /api/quests/q/decide"],
  ["act reject", () => api.act("q", "reject"), "POST /api/quests/q/stop"],
  ["act stop", () => api.act("q", "stop"), "POST /api/quests/q/stop"],
  ["act retry", () => api.act("q", "retry"), "POST /api/quests/q/restart"],
  ["resumeQuest", () => api.resumeQuest("q", "t"), "POST /api/quests/q/message"],
  ["restartQuest", () => api.restartQuest("q"), "POST /api/quests/q/restart"],
  ["pause", () => api.pause("q"), "POST /api/quests/q/pause"],
  ["unpause", () => api.unpause("q"), "POST /api/quests/q/unpause"],
  ["interrupt", () => api.interrupt("q"), "POST /api/quests/q/interrupt"],
  ["retryStep", () => api.retryStep("q", "s"), "POST /api/quests/q/steps/s/retry"],
  ["skipStep", () => api.skipStep("q", "s", "why"), "POST /api/quests/q/steps/s/skip"],
  ["gotoStep", () => api.gotoStep("q", "s", "t"), "POST /api/quests/q/steps/s/goto"],
  ["editFacts", () => api.editFacts("q", { a: 1 }), "PUT /api/quests/q/facts"],
  ["doctor", () => api.doctor(), "GET /api/health/doctor"],
  ["timeline", () => api.timeline("q"), "GET /api/quests/q/timeline"],
  ["steer", () => api.steer("q", "t"), "POST /api/quests/q/message"],
  ["stopAll", () => api.stopAll(), "POST /api/stop"],
  ["restartServer", () => api.restartServer(), "POST /api/restart"],
  ["resume", () => api.resume(), "POST /api/resume"],
  ["registryList agents", () => api.registryList("agents", "r"), "GET /api/agents?repo=r"],
  ["registryList cron", () => api.registryList("cron", null), "GET /api/registry/entries/cron"],
  ["registryList webhooks", () => api.registryList("webhooks", null), "GET /api/registry/entries/webhooks"],
  ["registryGet", () => api.registryGet("skills", "s", null), "GET /api/skills/s"],
  ["registrySave", () => api.registrySave("tools", "t", scope, { raw: "x" }), "PUT /api/tools/t?scope=project&repo=r1"],
  ["registryToggle", () => api.registryToggle("mcps", "m", user, true), "PATCH /api/mcps/m?scope=user"],
  ["registryDelete", () => api.registryDelete("pipelines", "p", user), "DELETE /api/pipelines/p?scope=user"],
  ["testSkill", () => api.testSkill("s", null), "POST /api/skills/s/test"],
  ["testAgent", () => api.testAgent("b", "r", "hi"), "POST /api/agents/b/test?repo=r"],
  ["testTool", () => api.testTool("t", null, { a: "1" }), "POST /api/tools/t/test"],
  ["testMcp", () => api.testMcp("m", null), "POST /api/mcps/m/test"],
  ["testPipeline", () => api.testPipeline("p", null), "POST /api/pipelines/p/test"],
  ["testCron", () => api.testCron("c", null), "POST /api/cron/c/test"],
  ["validateWebhook", () => api.validateWebhook("w", null), "POST /api/webhooks/w/validate"],
  ["testChannel", () => api.testChannel("n", null, true), "POST /api/channels/n/test"],
  ["runPipeline", () => api.runPipeline("p", "r", "go", { a: 1 }), "POST /api/pipelines/p/run"],
  ["cron", () => api.cron(), "GET /api/cron"],
  ["runCron", () => api.runCron("c"), "POST /api/cron/c/run"],
  ["cronRuns", () => api.cronRuns("c"), "GET /api/cron/c/runs?limit=20"],
  ["watcherDefs", () => api.watcherDefs(), "GET /api/watchers"],
  ["watches", () => api.watches(), "GET /api/watches"],
  ["addWatch", () => api.addWatch({ watcher: "w", params: {} }), "POST /api/watches"],
  ["removeWatch", () => api.removeWatch("w"), "DELETE /api/watches/w"],
  ["runWatch", () => api.runWatch("w"), "POST /api/watches/w/run"],
  ["resetWatch", () => api.resetWatch("w"), "POST /api/watches/w/reset"],
  ["resumeWatch", () => api.resumeWatch("w"), "POST /api/watches/w/resume"],
  ["watchRuns", () => api.watchRuns("w"), "GET /api/watches/w/runs?limit=20"],
  ["webhooks", () => api.webhooks(), "GET /api/webhooks"],
  ["deliveries", () => api.deliveries("w"), "GET /api/webhooks/w/deliveries?limit=20"],
  ["testWebhook", () => api.testWebhook("w", {}), "POST /api/webhooks/w/test"],
  ["channelResults", () => api.channelResults(), "GET /api/channel-results"],
  ["integrations", () => api.integrations("r"), "GET /api/integrations?repo=r"],
  ["setIntegrationEnabled", () => api.setIntegrationEnabled("i", user, false), "PATCH /api/integrations/i?scope=user"],
  ["saveIntegrationConfig", () => api.saveIntegrationConfig("i", user, {}), "PUT /api/integrations/i/config?scope=user"],
  ["packs", () => api.packs("r"), "GET /api/packs?repo=r"],
  ["inspectPack", () => api.inspectPack("github:o/r", user), "POST /api/packs/inspect"],
  ["inspectPackUpdate", () => api.inspectPackUpdate("o/r", user), "POST /api/packs/update"],
  ["installPack", () => api.installPack("t"), "POST /api/packs/install"],
  ["cancelPack", () => api.cancelPack("t"), "POST /api/packs/cancel"],
  ["removePack", () => api.removePack("o/r", user), "DELETE /api/packs/o/r?scope=user"],
  ["savePackSettings", () => api.savePackSettings("o/r", user, { enabled: false }), "PUT /api/packs/o/r/settings?scope=user"],
  ["verifyPacks", () => api.verifyPacks(user), "GET /api/packs/verify?scope=user"],
  ["outdatedPacks", () => api.outdatedPacks(user), "GET /api/packs/outdated?scope=user"],
  ["configSchema", () => api.configSchema(), "GET /api/config/schema"],
  ["registrySchemas", () => api.registrySchemas(), "GET /api/registry/schemas"],
  ["registrySchema", () => api.registrySchema("agent"), "GET /api/registry/schemas/agent"],
  ["validateRegistry", () => api.validateRegistry({ path: "p" }), "POST /api/registry/validate"],
  ["config", () => api.config(user), "GET /api/config?scope=user"],
  ["saveConfig", () => api.saveConfig(user, {}), "PUT /api/config?scope=user"],
  ["saveConfigYaml", () => api.saveConfigYaml(user, "configVersion: 1\n", "revision"), "PUT /api/config?scope=user"],
  ["keys", () => api.keys(), "GET /api/keys"],
  ["setKey", () => api.setKey("K", "v"), "PUT /api/keys/K"],
  ["deleteKey", () => api.deleteKey("K"), "DELETE /api/keys/K"],
  ["logs", () => api.logs("info", 50), "GET /api/logs?level=info&tail=50"],
  ["logs replay snapshot", () => api.logs("warn", 300, true), "GET /api/logs?level=warn&tail=300&replay=1"],
];

describe("every api call maps onto the typed daemon route", () => {
  beforeAll(install);
  afterAll(() => {
    seen.length = 0;
  });
  for (const [name, call, expected] of CALLS) {
    it(name, async () => {
      seen.length = 0;
      await call();
      expect(seen[0]).toBe(expected);
    });
  }

  it("builds analytics and session queries", async () => {
    seen.length = 0;
    await api.analytics("day", 7, "r");
    await api.sessions(" find ", null);
    expect(seen[0]).toContain("GET /api/analytics?groupBy=day&from=");
    expect(seen[0]).toContain("repo=r");
    expect(seen[1]).toBe("GET /api/sessions?limit=300&q=find");
  });

  it("sends the auto-switch toggle as a boolean body", async () => {
    putBodies.length = 0;
    await api.setProfileSettings(true);
    await api.setProfileSettings(false);
    expect(putBodies).toEqual([{ autoSwitch: true }, { autoSwitch: false }]);
  });

  it("includes the expected revision only in Config YAML saves", async () => {
    putBodies.length = 0;
    await api.saveConfigYaml(user, "configVersion: 1\n", "revision");
    await api.saveConfig(user, { configVersion: 1 });
    expect(putBodies).toEqual([{ raw: "configVersion: 1\n", expectedRevision: "revision" }, { value: { configVersion: 1 } }]);
  });

  it("preserves rejection reasons, resume guidance and restart options", async () => {
    bodies.length = 0;
    await api.reject("q");
    await api.resumeQuest("q", "continue this way");
    await api.restartQuest("q");
    await api.retry("q");
    expect(bodies).toEqual([{ reason: "rejected by human" }, { text: "continue this way" }, { fromStart: true }, {}]);
  });
});
