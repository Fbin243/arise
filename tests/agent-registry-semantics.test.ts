import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { semanticsFixture, semanticWrite } from "./fixtures/agent-semantics.js";
import { workflowCli } from "./fixtures/agent-workflow.js";

const registries = [
  {
    kind: "agents",
    value: { model: "fixture/model", permissions: { workspace: "read" } },
    invalid: { permissions: { workspace: "root" } },
  },
  { kind: "skills", raw: "A deterministic fixture skill.\n", invalid: { enabled: "no" } },
  { kind: "tools", value: { command: "/bin/echo", args: ["fixture"] }, invalid: { command: 42 } },
  { kind: "mcps", value: { command: "/bin/echo", args: ["fixture"] }, invalid: { command: 42 } },
  { kind: "pipelines", value: { steps: [{ id: "record", uses: "facts.set", with: { values: { ok: false } } }] }, invalid: { steps: [] } },
  { kind: "cron", raw: "enabled: false\nthen: {uses: event.emit, with: {event: custom.tick}}\n", invalid: { schedule: 42 } },
  {
    kind: "webhooks",
    raw: "enabled: false\nthen: [{uses: event.emit, with: {event: custom.tick}}]\n",
    invalid: { parser: 42 },
  },
  { kind: "channels", value: { send: "fixture.sh", enabled: false }, invalid: { send: 42 } },
  {
    kind: "triggers",
    raw: "enabled: false\nwhen: custom.tick\nthen: {uses: event.emit, with: {event: custom.tock}}\n",
    invalid: { when: 42 },
  },
];

test("all nine native registries persist valid documents and roll back invalid replacement through authorized MCP", async () => {
  const ctx = await semanticsFixture();
  try {
    for (const item of registries) {
      const identity = { kind: item.kind, id: "semantic-fixture", scope: "user" };
      const document = item.raw === undefined ? { value: item.value } : { raw: item.raw };
      const saved = await semanticWrite(ctx, "arise_registry_save", `registry_${item.kind}_save`, { ...identity, ...document });
      expect(saved).toMatchObject({ ok: true });
      const before = await ctx.data("arise_registry_get", { kind: item.kind, id: identity.id });
      const cli = await workflowCli(ctx.fixture, ["registry", "get", item.kind, identity.id]);
      expect(cli.code).toBe(0);
      expect(JSON.parse(cli.stdout)).toMatchObject({ data: before });
      const rejected = { ...identity, value: item.invalid };
      ctx.allow(`registry_${item.kind}_save`, rejected);
      const response = await ctx.client.callTool({ name: "arise_registry_save", arguments: rejected });
      expect(response.isError).toBe(true);
      expect(response.structuredContent).toMatchObject({ error: { httpStatus: 422 } });
      expect(await ctx.data("arise_registry_get", { kind: item.kind, id: identity.id })).toEqual(before);
      expect(
        await semanticWrite(ctx, "arise_registry_set_enabled", `registry_${item.kind}_set_enabled`, { ...identity, enabled: false }),
      ).toMatchObject({ ok: true });
      expect(await semanticWrite(ctx, "arise_registry_delete", `registry_${item.kind}_delete`, identity)).toMatchObject({ ok: true });
      expect((await ctx.client.callTool({ name: "arise_registry_get", arguments: { kind: item.kind, id: identity.id } })).isError).toBe(
        true,
      );
    }
    expect(ctx.approvals.length).toBeGreaterThan(30);
  } finally {
    await ctx.close();
  }
}, 60000);

test("all three authored native definitions retain exact nested schemas and reject invalid replacement atomically", async () => {
  const ctx = await semanticsFixture();
  const cases = [
    {
      kind: "actions",
      value: {
        run: "fixture.sh",
        with: { type: "object", properties: { nested: { type: "array", items: { type: "boolean" } } } },
        outputs: { type: "object" },
      },
      invalid: { protocol: 1, run: "fixture.sh" },
    },
    {
      kind: "events",
      value: { schema: { type: "object", properties: { values: { type: "array", items: { type: "null" } } } } },
      invalid: { schema: { type: "impossible" } },
    },
    { kind: "watchers", value: { run: "fixture.sh", enabled: false }, invalid: { run: 42 } },
  ];
  try {
    for (const item of cases) {
      const identity = { scope: "user", kind: item.kind, id: "fixture.semantic" };
      expect(await semanticWrite(ctx, "arise_definition_save", "definition_save", { ...identity, value: item.value })).toMatchObject({
        ok: true,
      });
      const file = join(ctx.fixture.ariseHome, item.kind, "fixture.semantic.yaml");
      const before = await readFile(file, "utf8");
      expect(await ctx.data("arise_definition_get", identity)).toMatchObject({ value: item.value });
      const cli = await workflowCli(ctx.fixture, ["definition", "get", identity.id, "--kind", item.kind, "--scope", "user"]);
      expect(cli.code).toBe(0);
      expect(JSON.parse(cli.stdout)).toMatchObject({ data: { value: item.value } });
      const invalid = { ...identity, value: item.invalid };
      ctx.allow("definition_save", invalid);
      expect((await ctx.client.callTool({ name: "arise_definition_save", arguments: invalid })).isError).toBe(true);
      expect(await readFile(file, "utf8")).toBe(before);
      expect(await semanticWrite(ctx, "arise_definition_delete", "definition_delete", identity)).toMatchObject({ ok: true });
    }
  } finally {
    await ctx.close();
  }
}, 30000);
