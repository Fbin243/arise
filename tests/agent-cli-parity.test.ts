import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SurfaceRequest } from "../packages/client/src/surface-catalog.js";
import { setup } from "../packages/mcp/src/test-fixture.js";
import { agentParityBaseline } from "../scripts/agent-parity-map.js";

const home = mkdtempSync(join(tmpdir(), "arise-cli-parity-"));
const cli = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));
const output = fileURLToPath(new URL("../packages/cli/src/output.ts", import.meta.url));
const calls: { method: string; url: URL; body: unknown; authorization: string | null }[] = [];
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const text = await request.text();
    calls.push({
      method: request.method,
      url: new URL(request.url),
      body: text === "" ? undefined : JSON.parse(text),
      authorization: request.headers.get("authorization"),
    });
    if (new URL(request.url).pathname === "/api/config") {
      return Response.json({ scope: "user", repo: null, value: { cli: { unattendedOperations: [] } } });
    }
    return Response.json({ ok: true, items: [], forms: [], sessions: [], token: "fixture-review-token" });
  },
});

afterAll(() => {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

async function invoke(args: string[], trusted = false) {
  const source = [
    `import { runCli } from ${JSON.stringify(cli)};`,
    `import { registerLocalApproval } from ${JSON.stringify(output)};`,
    "registerLocalApproval(async () => true);",
    `await runCli(${JSON.stringify(args)});`,
  ].join("\n");
  const argv = trusted ? ["--eval", source] : [cli, ...args];
  const child = Bun.spawn([process.execPath, ...argv], {
    cwd: home,
    env: {
      HOME: home,
      XDG_CONFIG_HOME: join(home, "xdg"),
      ARISE_HOME: join(home, "arise"),
      ARISE_API_URL: server.url.origin,
      ARISE_API_TOKEN: "isolated-parity-token",
      ARISE_TUNNEL: "none",
      PATH: "",
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("every frozen operation names a tool actually registered by the MCP server", async () => {
  const fixture = await setup();
  try {
    const { tools } = await fixture.client.listTools();
    const names = new Set(tools.map((tool) => tool.name));
    expect(agentParityBaseline.filter((row) => !names.has(row.mcp))).toEqual([]);
    expect(new Set(agentParityBaseline.map((row) => row.mcp)).size).toBe(139);
    expect(tools).toHaveLength(161);
    expect(fixture.calls).toEqual([]);
  } finally {
    await fixture.client.close();
    await fixture.server.close();
  }
});

const reads = [
  { args: ["system", "health"], path: "/api/health", query: {} },
  { args: ["system", "status"], path: "/api/status", query: {} },
  { args: ["metrics"], path: "/api/metrics", query: { format: "json" } },
  {
    args: ["sessions", "--q", "a & b", "--repo", "/exact/repo", "--quest", "full/id", "--limit", "7"],
    path: "/api/sessions",
    query: { q: "a & b", repo: "/exact/repo", questId: "full/id", limit: "7" },
  },
  { args: ["logs", "--tail", "7"], path: "/api/logs", query: { tail: "7" } },
  { args: ["quest", "activity", "full/id", "--limit", "7"], path: "/api/quests/full%2Fid/activity", query: { limit: "7" } },
  { args: ["quest", "steps", "full/id"], path: "/api/quests/full%2Fid/steps", query: {} },
  { args: ["quest", "timeline", "full/id"], path: "/api/quests/full%2Fid/timeline", query: {} },
  { args: ["quest", "transcript", "full/id"], path: "/api/quests/full%2Fid/transcript", query: {} },
  {
    args: ["quest", "forms", "list", "full/id", "--session", "session/id"],
    path: "/api/quests/full%2Fid/sessions/session%2Fid/forms",
    query: {},
  },
  { args: ["route", "list", "--repo", "/exact/repo"], path: "/api/routes", query: { repo: "/exact/repo" } },
  { args: ["config", "get", "--scope", "user"], path: "/api/config", query: { scope: "user" } },
  {
    args: ["registry", "get", "agents", "pack/agent", "--repo", "/exact/repo"],
    path: "/api/agents/pack%2Fagent",
    query: { repo: "/exact/repo" },
  },
  { args: ["webhook", "deliveries", "pack/hook", "--limit", "7"], path: "/api/webhooks/pack%2Fhook/deliveries", query: { limit: "7" } },
  {
    args: ["provider", "connection", "provider/id", "attempt/id", "--kind", "oauth"],
    path: "/api/providers/provider%2Fid/connection/oauth/attempt%2Fid",
    query: {},
  },
];

test("actual main commands preserve exact method, encoded selectors, every supplied query and authorization", async () => {
  for (const fixture of reads) {
    const before = calls.length;
    const result = await invoke([...fixture.args, "--json"]);
    expect(result, fixture.args.join(" ")).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toHaveProperty("data");
    expect(calls.slice(before)).toHaveLength(1);
    const call = calls[before];
    expect(call?.method).toBe("GET");
    expect(call?.url.pathname).toBe(fixture.path);
    expect(Object.fromEntries(call?.url.searchParams ?? [])).toEqual(fixture.query);
    expect(call?.authorization).toBe("Bearer isolated-parity-token");
    expect(call?.body).toBeUndefined();
  }
});

const ingress = {
  text: "fixture request",
  source: "fixture",
  channel: "fixture-channel",
  repo: "/exact/repo",
  labels: { priority: "low" },
  actor: "fixture-actor",
  pipeline: "pack/pipeline",
  mode: "interactive",
  facts: { nested: { values: [1, false, null] } },
  body: { external: ["payload"] },
  headers: { "x-fixture": "header" },
  query: { search: "a & b" },
  key: "fixture-idempotency",
} satisfies SurfaceRequest<"request_submit">["json"];

test("isolated trusted callbacks preserve complete input bodies through actual CLI dispatch", async () => {
  const fixtures = [
    { args: ["quest", "submit"], path: "/api/requests", body: ingress, policy: true },
    { args: ["route", "test-input"], path: "/api/routes/test", body: ingress, policy: false },
    {
      args: ["quest", "signal", "full/id"],
      path: "/api/quests/full%2Fid/signal",
      body: { kind: "stop", quest: "full/id", reason: "fixture reason" },
      policy: false,
    },
    {
      args: ["quest", "forms", "reply", "full/id", "--session", "session/id", "--form", "form/id"],
      path: "/api/quests/full%2Fid/sessions/session%2Fid/forms/form%2Fid/reply",
      body: { answer: { selected: ["one", "two"], detail: { keep: false } } },
      policy: false,
    },
    {
      args: ["pipeline", "run", "pack/pipeline"],
      path: "/api/pipelines/pack%2Fpipeline/run",
      body: { repo: "/exact/repo", prompt: "fixture", facts: { nested: [1, null] } },
      policy: true,
    },
  ];
  for (const [index, fixture] of fixtures.entries()) {
    const input = join(home, `body-${index}.json`);
    await Bun.write(input, JSON.stringify(fixture.body));
    const before = calls.length;
    const result = await invoke([...fixture.args, "--input", input], true);
    expect(result, fixture.args.join(" ")).toMatchObject({ exitCode: 0, stderr: "" });
    expect(calls.slice(before).map((call) => ({ ...call, url: call.url.href }))).toEqual([
      ...(fixture.policy
        ? [
            {
              method: "GET",
              url: `${server.url.origin}/api/config?scope=user`,
              body: undefined,
              authorization: "Bearer isolated-parity-token",
            },
          ]
        : []),
      { method: "POST", url: `${server.url.origin}${fixture.path}`, body: fixture.body, authorization: "Bearer isolated-parity-token" },
    ]);
  }
});

test("JSON remains fail closed even with a trusted callback and literal consent-looking flags", async () => {
  const input = join(home, "guarded.json");
  await Bun.write(input, JSON.stringify(ingress));
  const fixtures = [
    { args: ["quest", "submit", "--input", input], policy: true },
    { args: ["quest", "submit", "--input", input, "--approve"], policy: true },
    { args: ["quest", "submit", "--input", input, "--confirm"], policy: true },
    { args: ["system", "resume"], policy: true },
    { args: ["daemon", "restart"], policy: false },
    { args: ["worktree", "use", "full/id", "target", "--yes"], policy: false },
  ];
  for (const { args, policy } of fixtures) {
    const before = calls.length;
    const result = await invoke([...args, "--json"], true);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED", needsConfirm: true } });
    expect(calls.slice(before).map((call) => ({ ...call, url: call.url.href }))).toEqual(
      policy
        ? [
            {
              method: "GET",
              url: `${server.url.origin}/api/config?scope=user`,
              body: undefined,
              authorization: "Bearer isolated-parity-token",
            },
          ]
        : [],
    );
  }
});

test("routine JSON doctor and route previews dispatch without a policy grant or callback", async () => {
  const input = join(home, "routine.json");
  await Bun.write(input, JSON.stringify(ingress));
  for (const fixture of [
    { args: ["doctor", "get", "--cached"], method: "GET", path: "/api/health/doctor", body: undefined },
    { args: ["route", "test-input", "--input", input], method: "POST", path: "/api/routes/test", body: ingress },
  ]) {
    const before = calls.length;
    const result = await invoke([...fixture.args, "--json"]);
    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({ data: { ok: true } });
    expect(calls.slice(before)).toHaveLength(1);
    const call = calls[before];
    expect(call?.method).toBe(fixture.method);
    expect(call?.url.pathname).toBe(fixture.path);
    expect(call?.body).toEqual(fixture.body);
    expect(call?.authorization).toBe("Bearer isolated-parity-token");
  }
});
