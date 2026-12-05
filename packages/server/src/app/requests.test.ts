import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ScriptRunArgs } from "@arise/sdk/ports";
import { setup } from "./test-support.js";

const CHAT = "id: chat\nsteps:\n  - { id: talk, uses: agent, with: { agent: worker, prompt: hi } }\n";
const QUEST_CLI_TIMEOUT_MS = 30_000;
const QUEST_CLI_TEST_TIMEOUT_MS = QUEST_CLI_TIMEOUT_MS + 5_000;

function config(routes: string, extra = ""): Record<string, string> {
  return { "config.yaml": `configVersion: 1\nmodel: test/default\nroutes:\n${routes}${extra}`, "pipelines/chat.yaml": CHAT };
}

function names(s: ReturnType<typeof setup>): string[] {
  return s.engine.store.events.bus(["request.received", "quest.routed", "request.rejected"], 0).map((e) => e.name);
}

function postJson(s: ReturnType<typeof setup>, path: string, body: unknown) {
  return s.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

async function runQuestCli(s: ReturnType<typeof setup>, flags: readonly string[]): Promise<string> {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: s.rawApp.fetch });
  try {
    const cli = fileURLToPath(new URL("../../../cli/src/main.ts", import.meta.url));
    const child = Bun.spawn({
      cmd: [process.execPath, cli, "quest", "hello", ...flags],
      cwd: s.dir,
      env: {
        HOME: s.dir,
        ARISE_HOME: s.home,
        ARISE_API_URL: server.url.origin,
        ARISE_API_TOKEN: "test-api-token",
        ARISE_TUNNEL: "none",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: QUEST_CLI_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    return stdout.trim();
  } finally {
    await server.stop(true);
  }
}

async function questFacts(s: ReturnType<typeof setup>, id: string): Promise<unknown> {
  const response = await s.app.request(`/api/quests/${id}`);
  expect(response.status).toBe(200);
  const detail = (await response.json()) as { facts: unknown };
  return detail.facts;
}

describe("request ingress", () => {
  it("resolves a static route inline, then records the request, the quest and the decision in one commit", async () => {
    const s = setup({}, undefined, config("  - { id: all, pipeline: chat }\n"));
    const flushed: string[] = [];
    s.engine.bus.afterEmit = (event) => flushed.push(event.name);
    const result = await s.engine.requests.submit({
      text: "hello",
      source: "cli",
      labels: { team: "x" },
      facts: { "plan.mode": "direct" },
      actor: "me",
    });
    expect(result).toMatchObject({ ok: true, pipeline: "chat", route: { by: "static", rule: "all" }, duplicate: false });
    if (!result.ok) throw new Error("expected acceptance");
    expect(names(s)).toEqual(["request.received", "quest.routed"]);
    expect(flushed).toEqual([]);
    const [received] = s.engine.store.events.bus(["request.received"], 0);
    const [routed] = s.engine.store.events.bus(["quest.routed"], 0);
    expect(received?.source).toBe("ingress:cli");
    expect(received?.payload).toMatchObject({ source: "cli", text: "hello", actor: "me", mode: "interactive" });
    expect(routed?.payload).toMatchObject({
      questId: result.id,
      pipeline: "chat",
      route: { by: "static", rule: "all", request: received?.id },
    });
    const quest = s.engine.store.quests.must(result.id);
    expect(quest).toMatchObject({ pipeline: "chat", prompt: "hello", repo_id: null });
    expect(s.engine.store.labels.all(result.id)).toEqual({ team: "x" });
    expect(s.engine.store.facts.all(result.id)).toMatchObject({
      "plan.mode": "direct",
      "route.with": {},
      route: { by: "static", rule: "all", request: received?.id },
    });
    await s.engine.config.base.dispatcher.idle();
    expect(s.engine.store.quests.must(result.id).completed).toBe(1);
  });

  it("rolls the request back when the quest cannot be created", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    await expect(s.engine.requests.submit({ text: "x", source: "cli", parent: "missing-parent" })).rejects.toThrow();
    expect(names(s)).toEqual([]);
    expect(s.engine.store.quests.all()).toHaveLength(0);
  });

  it("lets an explicit pipeline win over channel and routes", async () => {
    const s = setup({}, undefined, config("  - { pipeline: simple }\n"));
    const result = await s.engine.requests.submit({ text: "x", source: "http", pipeline: "chat", channel: "none" });
    expect(result).toMatchObject({ ok: true, pipeline: "chat", route: { by: "explicit", rule: "chat" } });
  });

  it("routes a channel through its shorthand before the routes list", async () => {
    const s = setup({}, undefined, {
      ...config("  - { pipeline: simple }\n"),
      "channels/talk.yaml": "send: send.sh\npipeline: chat\n",
      "scripts/send.sh": "#!/bin/sh\n",
    });
    const result = await s.engine.requests.submit({ text: "x", source: "telegram", channel: "talk" });
    expect(result).toMatchObject({ ok: true, pipeline: "chat", route: { by: "channel", rule: "talk" } });
  });

  it("runs a route script and takes its pipeline, prompt and facts", async () => {
    const calls: ScriptRunArgs[] = [];
    const s = setup(
      {
        script: (args) => {
          calls.push(args);
          return { stdout: JSON.stringify({ pipeline: "chat", prompt: "rewritten", facts: { picked: true } }) };
        },
      },
      undefined,
      { ...config("  - { id: by-script, route: scripts/pick.sh }\n"), "scripts/pick.sh": "#!/bin/sh\n" },
    );
    const result = await s.engine.requests.submit({ text: "original", source: "mcp" });
    expect(result).toMatchObject({ ok: true, route: { by: "script", rule: "by-script" } });
    if (!result.ok) throw new Error("expected acceptance");
    expect(s.engine.store.quests.must(result.id).prompt).toBe("rewritten");
    expect(s.engine.store.facts.all(result.id)["picked"]).toBe(true);
    expect(JSON.parse(calls[0]?.input ?? "{}")).toMatchObject({ kind: "route", event: { text: "original", source: "mcp" } });
  });

  it("starts the router pipeline for an llm tier route and passes the request mode through with", async () => {
    const s = setup(
      {},
      undefined,
      config('  - id: ask\n    pipeline: simple\n    with: { mode: "{{ event.mode }}", pipelines: [chat] }\n'),
    );
    const result = await s.engine.requests.submit({ text: "x", source: "cron:nightly" });
    if (!result.ok) throw new Error("expected acceptance");
    expect(s.engine.store.facts.all(result.id)["route.with"]).toEqual({ mode: "autonomous", pipelines: ["chat"] });
    expect(s.engine.store.facts.all(result.id)["router.mode"]).toBeUndefined();
  });

  it("rejects with suggestions and records request.rejected when no route matches", async () => {
    const s = setup({}, undefined, config("  - { match: { source: telegram }, pipeline: chat }\n  - else: reject\n"));
    const result = await s.engine.requests.submit({ text: "x", source: "cli" });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("no matching route") });
    if (result.ok) throw new Error("expected rejection");
    expect(result.suggestions).toEqual(["chat", "simple"]);
    expect(names(s)).toEqual(["request.received", "request.rejected"]);
    expect(s.engine.store.quests.all()).toHaveLength(0);
  });

  it("rejects every request when no routes are configured", async () => {
    const s = setup({}, undefined, { "config.yaml": "configVersion: 1\nmodel: test/default\n" });
    const result = await s.engine.requests.submit({ text: "x", source: "cli" });
    expect(result).toMatchObject({ ok: false, suggestions: ["simple"] });
  });

  it("delivers a reply to the terminal route targets and still answers 422 style", async () => {
    const s = setup({}, undefined, config("  - { match: { source: telegram }, pipeline: chat }\n  - { else: reply, deliver: [local] }\n"));
    const result = await s.engine.requests.submit({ text: "x", source: "cli" });
    expect(result.ok).toBe(false);
    const out = join(s.home, "hooks", "output", "requests");
    expect(existsSync(out)).toBe(true);
    expect(readdirSync(out)).toHaveLength(1);
  });

  it("answers a redelivered key with the first quest and creates nothing new", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    const first = await s.engine.requests.submit({ text: "x", source: "telegram", key: "telegram:1:9" });
    const again = await s.engine.requests.submit({ text: "x", source: "telegram", key: "telegram:1:9" });
    if (!first.ok || !again.ok) throw new Error("expected acceptance");
    expect(again).toMatchObject({ id: first.id, duplicate: true, route: first.route });
    expect(s.engine.store.quests.all()).toHaveLength(1);
    expect(names(s)).toEqual(["request.received", "quest.routed"]);
  });

  it("refuses a request that names a repository it does not know", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    await expect(s.engine.requests.submit({ text: "x", source: "cli", repo: "nope" })).rejects.toThrow("unknown repo nope");
  });

  it("start throws the rejection message for module callers", async () => {
    const s = setup({}, undefined, config("  - else: reject\n"));
    await expect(s.engine.requests.start({ text: "x", source: "module" })).rejects.toThrow("no matching route");
  });

  it("does not let a script forge routing events", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    expect(() => s.engine.bus.emit("quest.routed", { questId: "q" }, { source: "script" })).toThrow("reserved routing event");
  });
});

describe("request ingress over http", () => {
  const post = (s: ReturnType<typeof setup>, body: unknown) => postJson(s, "/api/requests", body);

  it("answers 201 with the id and route, 200 for a redelivery and 422 with suggestions for a rejection", async () => {
    const s = setup({}, undefined, config("  - { match: { source: http }, pipeline: chat }\n  - else: reject\n"));
    const created = await post(s, { text: "hi", source: "http", key: "k" });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { id: string; route: unknown };
    expect(body.route).toEqual({ by: "static", rule: "0" });
    const again = await post(s, { text: "hi", source: "http", key: "k" });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(body.id);
    const rejected = await post(s, { text: "hi", source: "cli" });
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({ error: expect.stringContaining("no matching route"), suggestions: ["chat", "simple"] });
  });

  it("replays a keyed rejection with the original route diagnostics without rerunning the script", async () => {
    let calls = 0;
    const s = setup({ script: () => ({ exitCode: ++calls, stderr: "boom" }) }, undefined, {
      ...config("  - { id: pick, match: { source: http }, route: scripts/pick.sh }\n  - else: reject\n"),
      "scripts/pick.sh": "#!/bin/sh\n",
    });
    const input = { text: "x", source: "http", key: "failed-route" };
    const first = await post(s, input);
    const body = await first.json();
    expect(first.status).toBe(422);
    expect(body).toEqual({
      error: "no matching route; pipelines: chat, simple",
      suggestions: ["chat", "simple"],
      problems: ["route script failed (pick): exit 1: boom"],
    });
    const replay = await post(s, input);
    expect(replay.status).toBe(422);
    expect(await replay.json()).toEqual(body);
    expect(calls).toBe(1);
    expect(names(s)).toEqual(["request.received", "request.rejected"]);
  });

  it("returns empty problems on both attempts for a plain keyed rejection", async () => {
    const s = setup({}, undefined, config("  - else: reject\n"));
    const input = { text: "x", source: "http", key: "plain-rejection" };
    const body = { error: "no matching route; pipelines: chat, simple", suggestions: ["chat", "simple"], problems: [] };
    for (const response of [await post(s, input), await post(s, input)]) {
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual(body);
    }
    expect(names(s)).toEqual(["request.received", "request.rejected"]);
  });

  it("replays a legacy keyed rejection with empty problems", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    const input = { text: "x", source: "http", key: "legacy-rejection" };
    const payload = { request: "original-request", error: "original error", suggestions: ["old-pipeline"] };
    const event = s.engine.bus.emit("request.rejected", payload, { source: "ingress:http", key: input.key });
    expect(event?.payload).toEqual(payload);
    const replay = await post(s, input);
    expect(replay.status).toBe(422);
    expect(await replay.json()).toEqual({ error: payload.error, suggestions: payload.suggestions, problems: [] });
    expect(names(s)).toEqual(["request.rejected"]);
  });

  it("validates the body and the removed create route is gone", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    expect((await post(s, { source: "cli" })).status).toBe(400);
    expect((await post(s, { text: "x" })).status).toBe(400);
    const legacy = await s.app.request("/api/quests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "x", pipeline: "chat" }),
    });
    expect(legacy.status).toBe(404);
  });

  it.each(["/api/requests", "/api/routes/test"])("returns 404 for an unknown managed repo on %s without side effects", async (path) => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    const repos = s.engine.store.repos.all();
    const response = await postJson(s, path, { text: "hi", source: "http", pipeline: "chat", repo: "qa-does-not-exist" });
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 404,
      body: { error: "unknown repo qa-does-not-exist" },
    });
    expect(s.engine.store.repos.all()).toEqual(repos);
    expect(s.engine.store.quests.all()).toHaveLength(0);
    expect(names(s)).toEqual([]);
  });

  it.each(["id", "name", "path"] as const)("previews and submits a request using the managed repo %s", async (field) => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    const input = { text: "hi", source: "http", pipeline: "chat", repo: s.rt[field] };
    const route = { by: "explicit", rule: "chat" };
    const preview = await postJson(s, "/api/routes/test", input);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({ ok: true, pipeline: "chat", route });
    expect(s.engine.store.quests.all()).toHaveLength(0);
    expect(names(s)).toEqual([]);

    const submitted = await post(s, input);
    expect(submitted.status).toBe(201);
    const body = (await submitted.json()) as { id: string };
    expect(s.engine.store.quests.must(body.id)).toMatchObject({ repo_id: s.rt.id, pipeline: "chat" });
  });

  it("replays an accepted key before looking up an unknown managed repo", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    const input = { text: "hi", source: "http", pipeline: "chat", key: "replay", repo: s.rt.id };
    const original = await post(s, input);
    expect(original.status).toBe(201);
    const repos = s.engine.store.repos.all();
    const replay = await post(s, { ...input, repo: "qa-does-not-exist" });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(await original.json());
    expect(s.engine.store.repos.all()).toEqual(repos);
    expect(s.engine.store.quests.all()).toHaveLength(1);
    expect(names(s)).toEqual(["request.received", "quest.routed"]);
  });
});

describe("quest CLI planning flags", () => {
  it(
    "preserves --direct with --mode interactive",
    async () => {
      const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
      const { id } = JSON.parse(await runQuestCli(s, ["--direct", "--mode", "interactive"])) as { id: string };
      expect(await questFacts(s, id)).toMatchObject({ "plan.mode": "direct" });
    },
    QUEST_CLI_TEST_TIMEOUT_MS,
  );

  it(
    "preserves --grill with --key and replays the original quest",
    async () => {
      const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
      const flags = ["--grill", "--key", "planning-replay"];
      const first = JSON.parse(await runQuestCli(s, flags)) as { id: string };
      expect(JSON.parse(await runQuestCli(s, flags))).toMatchObject({ id: first.id });
      expect(s.engine.store.quests.all()).toHaveLength(1);
      expect(await questFacts(s, first.id)).toMatchObject({ "plan.mode": "grill" });
    },
    QUEST_CLI_TEST_TIMEOUT_MS + QUEST_CLI_TIMEOUT_MS,
  );

  it.each([
    ["--direct", ["--direct"], "direct"],
    ["--grill", ["--grill"], "grill"],
  ] as const)(
    "preserves standalone %s",
    async (_label, flags, mode) => {
      const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
      const output = await runQuestCli(s, flags);
      const id = /^quest (\S+) accepted$/.exec(output)?.[1];
      if (id === undefined) throw new Error(`Unexpected quest output: ${output}`);
      expect(await questFacts(s, id)).toMatchObject({ "plan.mode": mode });
    },
    QUEST_CLI_TEST_TIMEOUT_MS,
  );

  it.each([
    [
      "an explicit flag",
      { flags: ["--direct", "--mode", "autonomous"], inputMode: "grill", planMode: "direct", executionMode: "autonomous" },
    ],
    ["both flags", { flags: ["--grill", "--direct"], inputMode: "direct", planMode: "grill", executionMode: "interactive" }],
    ["no planning flags", { flags: [], inputMode: "grill", planMode: "grill", executionMode: "interactive" }],
  ] as const)(
    "preserves unrelated facts with %s",
    async (_label, { flags, inputMode, planMode, executionMode }) => {
      const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
      const file = join(s.dir, "facts.json");
      writeFileSync(file, JSON.stringify({ "plan.mode": inputMode, "qa.context": { keep: true } }));
      const { id } = JSON.parse(await runQuestCli(s, ["--facts", file, ...flags])) as { id: string };
      expect(await questFacts(s, id)).toMatchObject({ "plan.mode": planMode, "qa.context": { keep: true } });
      const [request] = s.engine.store.events.bus(["request.received"], 0);
      expect(request?.payload).toMatchObject({ mode: executionMode });
    },
    QUEST_CLI_TEST_TIMEOUT_MS,
  );
});

describe("route dry run", () => {
  const test = (s: ReturnType<typeof setup>, body: unknown) => postJson(s, "/api/routes/test", body);

  it("resolves like a real request without creating a quest, events or metrics", async () => {
    const s = setup(
      {},
      undefined,
      config("  - { id: web, match: { source: http }, pipeline: chat, with: { depth: 2 } }\n  - else: reject\n"),
    );
    const response = await test(s, { text: "hi", source: "http" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      pipeline: "chat",
      route: { by: "static", rule: "web" },
      with: { depth: 2 },
      reason: "route web matched",
      router: null,
      problems: [],
    });
    expect(s.engine.store.quests.all()).toHaveLength(0);
    expect(names(s)).toEqual([]);
    expect(s.engine.telemetry.metrics.snapshot().some((family) => family.name === "arise_routes_total")).toBe(false);
  });

  it("reports explicit and channel tiers", async () => {
    const s = setup({}, undefined, {
      ...config("  - else: reject\n"),
      "channels/talk.yaml": "send: send.sh\npipeline: chat\n",
      "scripts/send.sh": "#!/bin/sh\n",
    });
    expect(await (await test(s, { text: "x", source: "cli", pipeline: "simple" })).json()).toMatchObject({
      route: { by: "explicit", rule: "simple" },
      reason: 'request named pipeline "simple"',
    });
    expect(await (await test(s, { text: "x", source: "telegram", channel: "talk" })).json()).toMatchObject({
      route: { by: "channel", rule: "talk" },
      reason: 'channel "talk" routes to a fixed pipeline',
    });
  });

  it("runs a route script and reports its choice", async () => {
    const s = setup({ script: () => ({ stdout: JSON.stringify({ pipeline: "chat" }) }) }, undefined, {
      ...config("  - { id: pick, route: scripts/pick.sh }\n"),
      "scripts/pick.sh": "#!/bin/sh\n",
    });
    expect(await (await test(s, { text: "x", source: "cli" })).json()).toMatchObject({
      ok: true,
      route: { by: "script", rule: "pick" },
      reason: "route script pick selected the pipeline",
    });
    expect(s.engine.store.quests.all()).toHaveLength(0);
  });

  it("reports a rejection with suggestions and failed script details", async () => {
    const s = setup({ script: () => ({ exitCode: 1, stderr: "boom" }) }, undefined, {
      ...config("  - { id: pick, route: scripts/pick.sh }\n  - else: reject\n"),
      "scripts/pick.sh": "#!/bin/sh\n",
    });
    const body = (await (await test(s, { text: "x", source: "cli" })).json()) as { ok: boolean; problems: string[]; suggestions: string[] };
    expect(body).toMatchObject({
      ok: false,
      rejected: expect.stringContaining("no matching route"),
      suggestions: ["chat", "simple"],
      action: "reject",
    });
    expect(body.problems[0]).toContain("route script failed (pick)");
    expect(names(s)).toEqual([]);
  });

  it("reports that a router pipeline route would go to the router with its allowlist", async () => {
    const s = setup({}, undefined, {
      ...config("  - { id: ask, pipeline: ask, with: { pipelines: [chat] } }\n"),
      "pipelines/ask.yaml": "id: ask\nsteps:\n  - { id: route, uses: router.route }\n",
    });
    const body = (await (await test(s, { text: "x", source: "cli" })).json()) as { ok: boolean; pipeline: string; router: unknown };
    expect(body).toMatchObject({ ok: true, pipeline: "ask", router: { pipelines: ["chat"] } });
    expect(s.engine.store.quests.all()).toHaveLength(0);
  });

  it("validates the body", async () => {
    const s = setup({}, undefined, config("  - { pipeline: chat }\n"));
    expect((await test(s, { source: "cli" })).status).toBe(400);
  });

  it("lists the configured routes, channels and pipelines", async () => {
    const s = setup({}, undefined, {
      ...config("  - { id: web, match: { source: http }, pipeline: chat }\n  - else: reject\n"),
      "channels/talk.yaml": "send: send.sh\npipeline: chat\n",
      "scripts/send.sh": "#!/bin/sh\n",
    });
    const view = (await (await s.app.request("/api/routes")).json()) as { routes: unknown[]; channels: unknown[]; pipelines: string[] };
    expect(view.routes).toHaveLength(2);
    expect(view.channels).toEqual([{ id: "talk", pipeline: "chat" }]);
    expect(view.pipelines).toEqual(["chat", "simple"]);
    expect((await s.app.request(`/api/routes?repo=${s.rt.name}`)).status).toBe(200);
  });
});

describe("route observability", () => {
  it("counts routed and rejected requests and exposes the route on quest detail", async () => {
    const s = setup({}, undefined, config("  - { id: web, match: { source: http }, pipeline: chat }\n  - else: reject\n"));
    const ok = await s.engine.requests.submit({ text: "x", source: "http" });
    await s.engine.requests.submit({ text: "x", source: "cli" });
    if (!ok.ok) throw new Error("expected acceptance");
    const samples = s.engine.telemetry.metrics.snapshot().find((family) => family.name === "arise_routes_total")?.samples ?? [];
    expect(samples).toEqual([
      { name: "arise_routes_total", labels: { outcome: "routed", route: "web", tier: "static" }, value: 1 },
      { name: "arise_routes_total", labels: { outcome: "rejected", route: "none", tier: "none" }, value: 1 },
    ]);
    expect(s.engine.queries.detail(ok.id)?.route).toMatchObject({ by: "static", rule: "web" });
  });

  it("reports no route for a quest without a decision", () => {
    const s = setup();
    const id = s.engine.life.createQuest(null, "p", "simple");
    expect(s.engine.queries.detail(id)?.route).toBeNull();
  });
});
