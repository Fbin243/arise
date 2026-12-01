import { afterEach, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { onboardingConfig, ready, startOnboarding, stopOnboarding, type OnboardingFixture } from "./fixtures/agent-onboarding.js";
import { workflowData, workflowMcp } from "./fixtures/agent-workflow.js";

const fixtures: OnboardingFixture[] = [];
afterEach(async () => {
  for (const instance of fixtures.splice(0)) await stopOnboarding(instance);
}, 10000);

async function fixture() {
  const result = await startOnboarding();
  fixtures.push(result);
  await ready(result);
  return result;
}

test("real daemon accepts exact raw config, nested bundled-pack settings and structured replacement without losing pack settings", async () => {
  const input = await fixture();
  const raw = { scope: "user", raw: `${onboardingConfig}# fixture-only preserved formatting\n` };
  const config = { plan: { mode: "direct", maxQuestionRounds: 1, maxRevisionRounds: 2 } };
  const pack = { scope: "user", id: "arise/code", config };
  const value = {
    scope: "user",
    value: {
      configVersion: 1,
      modules: {
        github: { enabled: false },
        telegram: { enabled: false },
        router: { enabled: false },
        repo: { enabled: false },
        code: { enabled: false, config: { nested: [false, 0, "", null] } },
      },
    },
  };
  const badPack = { scope: "user", id: "arise/code", config: { plan: { mode: "invalid" } } };
  const badRaw = { scope: "user", raw: "configVersion: [\n" };
  const allowed = [
    { operation: "config_set", input: raw },
    { operation: "pack_settings_set", input: pack },
    { operation: "config_set", input: value },
    { operation: "pack_settings_set", input: badPack },
    { operation: "config_set", input: badRaw },
  ];
  const mcp = await workflowMcp(input, {
    approve: async (request) =>
      request.target === `http://127.0.0.1:${input.port}` &&
      allowed.some((item) => item.operation === request.operation && JSON.stringify(item.input) === JSON.stringify(request.input)),
  });
  const path = join(input.ariseHome, "config.yaml");
  try {
    expect(await workflowData(mcp.client, "arise_config_set", raw)).toMatchObject({ ok: true });
    expect(await readFile(path, "utf8")).toBe(raw.raw);
    expect(await workflowData(mcp.client, "arise_pack_settings_set", pack)).toMatchObject({ ok: true });
    expect(await workflowData(mcp.client, "arise_pack_get", { id: "arise/code" })).toMatchObject({ enabled: false, config });
    expect(await workflowData(mcp.client, "arise_config_set", value)).toMatchObject({ ok: true });
    expect(await workflowData(mcp.client, "arise_config_get", { scope: "user" })).toMatchObject({
      value: { ...value.value, packs: { "arise/code": { config } } },
    });
    const preserved = await readFile(path, "utf8");
    for (const [name, args] of [
      ["arise_pack_settings_set", badPack],
      ["arise_config_set", badRaw],
    ] as const) {
      const result = await mcp.client.callTool({ name, arguments: args });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ error: { httpStatus: 422 } });
      expect(await readFile(path, "utf8")).toBe(preserved);
    }
    expect(mcp.calls.some((call) => /\/providers\/|\/agents\/ask|\/scripts\/test/.test(call.path))).toBe(false);
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 30000);

test("real client rejects oversized YAML/JSON and script overflow before approval or daemon side effects", async () => {
  const input = await fixture();
  let approvals = 0;
  const mcp = await workflowMcp(input, {
    approve: async () => {
      approvals++;
      return false;
    },
  });
  const before = await readFile(join(input.ariseHome, "config.yaml"), "utf8");
  try {
    for (const [name, arguments_] of [
      ["arise_config_set", { scope: "user", raw: "雪".repeat(90_000) }],
      ["arise_webhook_test", { id: "missing", payload: { nested: ["雪".repeat(90_000)] } }],
      ["arise_guardrail_save", { id: "missing", scope: "user", value: { nested: ["雪".repeat(90_000)] } }],
    ] as const) {
      expect((await mcp.client.callTool({ name, arguments: arguments_ })).isError).toBe(true);
    }
    expect(approvals).toBe(0);
    expect(mcp.calls).toEqual([]);
    const path = join(input.root, "bounded-script.json");
    for (const raw of ['{"nested":[1e400]}', JSON.stringify({ nested: ["雪".repeat(90_000)] })]) {
      await writeFile(path, raw);
      const result = await cli(input, ["script", "test", "never-run.sh", "--input", path]);
      expect(result.code).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "INVALID_INPUT" } });
      expect(result.stderr).toBe("");
    }
    expect(await readFile(join(input.ariseHome, "config.yaml"), "utf8")).toBe(before);
  } finally {
    await mcp.client.close();
    await mcp.server.close();
  }
}, 30000);

async function cli(input: OnboardingFixture, args: string[], stdin?: string) {
  const child = Bun.spawn([...input.command, ...args, "--json"], {
    cwd: join(input.root, "cwd"),
    env: input.env,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 7000,
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { stdout, stderr, code };
}

test("spawned CLI pack inline/file/stdin paths reject overflow and cannot self-authorize valid config", async () => {
  const input = await fixture();
  const path = join(input.root, "pack-config.json");
  const invalid = '{"nested":{"value":1e400}}';
  await writeFile(path, invalid);
  const before = await readFile(join(input.ariseHome, "config.yaml"), "utf8");
  for (const args of [
    ["pack", "config", "arise/code", "--config-json", invalid],
    ["pack", "config", "arise/code", "--config-file", path],
    ["pack", "config", "arise/code", "--config-file", "-"],
  ]) {
    const result = await cli(input, args, invalid);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(result.stderr).toBe("");
  }
  const valid = '{"plan":{"mode":"direct","maxQuestionRounds":1}}';
  const denied = await cli(input, ["pack", "config", "arise/code", "--config-file", "-"], valid);
  expect(denied.code).toBe(1);
  expect(JSON.parse(denied.stdout)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
  expect(await readFile(join(input.ariseHome, "config.yaml"), "utf8")).toBe(before);
}, 30000);
