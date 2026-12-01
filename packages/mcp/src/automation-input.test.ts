import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";

const scopedWrites = [
  { name: "arise_guardrail_set_enabled", fields: { id: "fixture", enabled: false } },
  { name: "arise_guardrail_delete", fields: { id: "fixture" } },
  { name: "arise_registry_set_enabled", fields: { kind: "agents", id: "fixture", enabled: false } },
  { name: "arise_registry_delete", fields: { kind: "agents", id: "fixture" } },
  { name: "arise_integration_set_enabled", fields: { id: "fixture", enabled: false } },
  { name: "arise_integration_config_set", fields: { id: "fixture", value: { nested: [false, null] } } },
  { name: "arise_pack_inspect", fields: { source: "owner/name" } },
  { name: "arise_pack_update_review", fields: { id: "owner/name" } },
  { name: "arise_pack_restore_review", fields: {} },
  { name: "arise_pack_settings_set", fields: { id: "owner/name", config: { nested: [false, null] } } },
  { name: "arise_pack_remove", fields: { id: "owner/name" } },
];

for (const operation of scopedWrites) {
  test.each([{ scope: "project" }, { scope: "user", repo: "unexpected" }])(
    `${operation.name} refuses contradictory selectors before approval: %j`,
    async (selector) => {
      let approvals = 0;
      const { client, calls } = await setup({
        options: {
          approve: async () => {
            approvals++;
            return true;
          },
        },
      });
      try {
        expect((await client.callTool({ name: operation.name, arguments: { ...operation.fields, ...selector } })).isError).toBe(true);
        expect(approvals).toBe(0);
        expect(calls).toEqual([]);
      } finally {
        await client.close();
      }
    },
  );
}

test.each([
  { payload: null, headers: { count: 3, values: ["one", "two"], nested: { enabled: false } } },
  { payload: [false, 0, "", null], headers: {} },
])("webhook testing preserves native JSON header and payload values: %j", async (body) => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    expect((await client.callTool({ name: "arise_webhook_test", arguments: { id: "pack/hook", ...body } })).isError).not.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual(body);
  } finally {
    await client.close();
  }
});

test.each([
  { name: "arise_guardrail_save", input: { id: "fixture", scope: "user", raw: "雪".repeat(90_000) } },
  { name: "arise_webhook_test", input: { id: "fixture", payload: { nested: ["雪".repeat(90_000)] } } },
  { name: "arise_config_set", input: { scope: "user", raw: "x".repeat(262_145) } },
  { name: "arise_watch_add", input: { watcher: "fixture", quest: "quest", session: "session", params: { nested: [false, null] } } },
  { name: "arise_registry_test", input: { kind: "webhooks", id: "fixture", repo: "unexpected", input: {} } },
])("oversized or contradictory structured/raw input fails before approval: $name", async ({ name, input }) => {
  let approvals = 0;
  const { client, calls } = await setup({
    options: {
      approve: async () => {
        approvals++;
        return true;
      },
    },
  });
  try {
    expect((await client.callTool({ name, arguments: input })).isError).toBe(true);
    expect(approvals).toBe(0);
    expect(calls).toEqual([]);
  } finally {
    await client.close();
  }
});
