import { afterEach, describe, expect, test } from "bun:test";
import { scriptedRuntime } from "./fixtures/scripted-runtime.js";
import { join } from "node:path";
import { type Recorder, type Rig, E2E_TIMEOUT_MS, PYTHON, bootExample, sign, startRecorder, stepStates } from "./examples-support.js";

const SECRET = "hook-secret";
const PIPELINE = "arise-examples/support-triage:ticket-triage";
const HOOK = "/hooks/helpdesk";
const INSTALLED_PACK = "packs/arise-examples/support-triage/1.0.2";

interface Triage {
  category: string;
  priority: string;
  summary: string;
  reply: string;
}

const prompts: string[] = [];

function classify(prompt: string): Triage {
  prompts.push(prompt);
  if (prompt.includes("refund")) {
    return { category: "billing", priority: "high", summary: "customer wants a refund", reply: "We are looking into your refund." };
  }
  return { category: "how-to", priority: "low", summary: "usage question", reply: "Here is how to export your data." };
}

function boot(recorder: Recorder): Promise<Rig> {
  prompts.length = 0;
  const runtime = scriptedRuntime(async ({ prompt }) => ({ ...classify(prompt) }));
  return bootExample({
    example: "support-triage",
    packs: ["support-triage"],
    runtimes: [runtime],
    env: {
      HELPDESK_WEBHOOK_SECRET: SECRET,
      SLACK_API_URL: recorder.url,
      SLACK_BOT_TOKEN: "xoxb-test",
      SLACK_CHANNEL: "#support",
    },
  });
}

function ticketBody(id: string, over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "ticket.created",
    ticket: { id, subject: "Question", body: "How do I export?", requester: "pat@example.com", tags: [], ...over },
  });
}

function deliver(rig: Rig, raw: string, secret = SECRET): Promise<Response> {
  return rig.post(HOOK, raw, { "x-helpdesk-signature": sign(secret, raw), "content-type": "application/json" });
}

function quests(rig: Rig) {
  return rig.engine.store.quests.all();
}

describe.skipIf(PYTHON === null)(
  "support ticket triage installed from the sample pack (webhook, trigger, agent, approval, channel)",
  () => {
    const recorders: Recorder[] = [];
    const rigs: Rig[] = [];
    afterEach(() => {
      for (const r of rigs.splice(0)) r.close();
      for (const r of recorders.splice(0)) r.stop();
    });

    async function start(maskPii: "stub" | "real"): Promise<{ rig: Rig; slack: Recorder }> {
      const slack = startRecorder();
      recorders.push(slack);
      const rig = await boot(slack);
      rigs.push(rig);
      const script = rig.engine.ports.script;
      const run = script.run.bind(script);
      const maskPath = join(rig.home, INSTALLED_PACK, "scripts/mask-pii.py");
      script.run = async (args) => {
        if (args.env["ARISE_KIND"] !== "guardrail" || args.path !== maskPath) return run(args);
        if (maskPii === "real") return run({ ...args, timeoutSec: 30 });
        return { exitCode: 0, stdout: JSON.stringify({ decision: "allow" }), stderr: "", timedOut: false, truncated: false };
      };
      return { rig, slack };
    }

    test(
      "an installed agent's beforeAgent guardrail modifies the prompt before classification and automatic reply",
      async () => {
        const { rig, slack } = await start("real");
        const installed = join(rig.home, INSTALLED_PACK);
        expect(await (await rig.post("/api/packs/validate", { path: installed })).json()).toMatchObject({ ok: true, problems: [] });
        const guardrails: { path: string; input: string; stdout: string }[] = [];
        const run = rig.engine.ports.script.run.bind(rig.engine.ports.script);
        rig.engine.ports.script.run = async (args) => {
          const result = await run(args);
          if (args.env["ARISE_KIND"] === "guardrail") guardrails.push({ path: args.path, input: args.input, stdout: result.stdout });
          return result;
        };
        const raw = ticketBody("T-1", { body: "How do I export? Call me on +1 415 555 0100" });
        expect((await deliver(rig, raw)).status).toBe(202);
        await rig.until(() => quests(rig).length === 1 && quests(rig)[0]?.completed === 1, "the quest to complete");

        const [quest] = quests(rig);
        expect(quest).toMatchObject({ pipeline: PIPELINE, repo_id: null, completed: 1 });
        expect(rig.engine.store.labels.all(quest?.id ?? "")).toEqual({ team: "support" });
        expect(rig.engine.store.facts.all(quest?.id ?? "")).toMatchObject({ ticket: "T-1", requester: "pat@example.com" });
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain("[email]");
        expect(prompts[0]).toContain("[phone]");
        expect(prompts[0]).not.toContain("pat@example.com");
        expect(prompts[0]).not.toContain("555");
        expect(guardrails).toHaveLength(1);
        expect(guardrails[0]?.path).toBe(join(installed, "scripts/mask-pii.py"));
        expect(JSON.parse(guardrails[0]?.input ?? "{}")).toMatchObject({
          kind: "guardrail",
          point: "beforeAgent",
          quest: { id: quest?.id },
          step: { id: "classify" },
        });
        expect(JSON.parse(guardrails[0]?.input ?? "{}").input.prompt).toContain("pat@example.com");
        expect(JSON.parse(guardrails[0]?.stdout ?? "{}")).toMatchObject({
          decision: "modify",
          input: { prompt: prompts[0] },
        });
        expect(stepStates(rig.engine, quest?.id ?? "")).toMatchObject({
          classify: "succeeded",
          autoReply: "succeeded",
          approval: "skipped",
          sendReply: "skipped",
        });
        expect(stepStates(rig.engine, quest?.id ?? "")).not.toHaveProperty("mask");
        expect(slack.posts.map((p) => p.body["text"])).toEqual(["Ticket T-1 (how-to): Here is how to export your data."]);
      },
      E2E_TIMEOUT_MS,
    );

    test(
      "a high priority ticket asks on Slack, and the Approve button becomes a decide signal",
      async () => {
        const { rig, slack } = await start("stub");
        expect((await deliver(rig, ticketBody("T-2", { subject: "Charged twice", body: "I want a refund" }))).status).toBe(202);
        await rig.until(() => slack.posts.length === 1, "the approval request on slack");

        const [quest] = quests(rig);
        const questId = quest?.id ?? "";
        expect(quest?.completed).toBe(0);
        const blocks = slack.posts[0]?.body["blocks"] as { type: string; elements?: { action_id: string; value: string }[] }[];
        const buttons = blocks.find((b) => b.type === "actions")?.elements ?? [];
        expect(buttons.map((b) => b.action_id)).toEqual(["approve", "reject"]);
        expect(slack.posts[0]?.headers["authorization"]).toBe("Bearer xoxb-test");
        expect(stepStates(rig.engine, questId)).toMatchObject({ classify: "succeeded", autoReply: "skipped" });

        const approve = buttons.find((b) => b.action_id === "approve");
        const click = await rig.post(`/api/quests/${questId}/signal`, approve?.value ?? "");
        expect(click.status).toBe(200);
        await rig.until(() => rig.engine.store.quests.must(questId).completed === 1, "the quest to complete after the click");
        expect(stepStates(rig.engine, questId)).toMatchObject({ approval: "succeeded", sendReply: "succeeded" });
        expect(slack.posts.map((p) => p.body["text"]).at(-1)).toBe("Ticket T-2 (billing): We are looking into your refund.");
      },
      E2E_TIMEOUT_MS,
    );

    test(
      "the trigger drops spam, dedupes a repeated ticket and the webhook rejects a bad signature",
      async () => {
        const { rig } = await start("stub");
        const spam = ticketBody("T-3", { tags: ["spam"] });
        expect((await deliver(rig, spam)).status).toBe(202);
        expect((await deliver(rig, ticketBody("T-4"))).status).toBe(202);
        expect((await deliver(rig, ticketBody("T-4"))).status).toBe(202);
        expect((await deliver(rig, ticketBody("T-5"), "wrong-secret")).status).toBe(401);
        await rig.until(() => quests(rig).filter((q) => q.completed === 1).length === 1, "the quest to complete");
        await rig.pump();
        await rig.pump();
        expect(quests(rig).map((q) => rig.engine.store.facts.all(q.id)["ticket"])).toEqual(["T-4"]);
        expect(rig.engine.store.events.bus(["custom.helpdesk.ticket.created"], 0)).toHaveLength(3);
      },
      E2E_TIMEOUT_MS,
    );

    test(
      "rejecting the approval keeps the reply from being sent and holds the quest for a human",
      async () => {
        const { rig, slack } = await start("stub");
        expect((await deliver(rig, ticketBody("T-6", { body: "I want a refund" }))).status).toBe(202);
        await rig.until(() => slack.posts.length === 1, "the approval request on slack");
        const questId = quests(rig)[0]?.id ?? "";
        const blocks = slack.posts[0]?.body["blocks"] as { type: string; elements?: { action_id: string; value: string }[] }[];
        const reject = blocks.find((b) => b.type === "actions")?.elements?.find((b) => b.action_id === "reject");
        expect((await rig.post(`/api/quests/${questId}/signal`, reject?.value ?? "")).status).toBe(200);
        await rig.until(() => stepStates(rig.engine, questId)["approval"] === "failed", "the approval to fail");
        await rig.pump();
        expect(stepStates(rig.engine, questId)["sendReply"]).not.toBe("succeeded");
        expect(rig.engine.store.quests.must(questId).completed).toBe(0);
        expect(slack.posts.map((p) => p.body["text"]).some((text) => String(text).includes("We are looking into your refund"))).toBe(false);
      },
      E2E_TIMEOUT_MS,
    );
  },
);
