import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";
import type { ApprovalRequest } from "./tools.js";

for (const scope of [{ scope: "user" }, { scope: "project", repo: "/exact/a & b/雪" }]) {
  test.each([
    { raw: "configVersion: 1\nmodules:\n  code: { enabled: false }\n" },
    { value: { modules: { code: { enabled: false, config: { nested: [0, false, null, ""] } } } } },
  ])(`configuration replacement in ${scope.scope} scope preserves raw/value variant %j and exact approval`, async (body) => {
    const approvals: ApprovalRequest[] = [];
    const { client, calls } = await setup({
      options: {
        approve: async (request) => {
          approvals.push(request);
          return true;
        },
      },
    });
    try {
      const input = { ...scope, ...body };
      const result = await client.callTool({ name: "arise_config_set", arguments: input });
      expect(result.isError).not.toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url.pathname).toBe("/api/config");
      expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual(scope);
      expect(calls[0]?.body).toEqual(body);
      expect(approvals[0]).toMatchObject({ operation: "config_set", target: "http://127.0.0.1:7777", input });
    } finally {
      await client.close();
    }
  });
}

test.each([
  {},
  { raw: "configVersion: 1\n", value: {} },
  { raw: false },
  { value: [] },
  { value: null },
  { raw: "configVersion: 1\n", confirm: true },
  { value: {}, repo: "unexpected-repo" },
  { scope: "project", value: {} },
])("invalid config variant or scope %j fails before approval and HTTP", async (body) => {
  const approvals: ApprovalRequest[] = [];
  const { client, calls } = await setup({
    options: {
      approve: async (request) => {
        approvals.push(request);
        return true;
      },
    },
  });
  try {
    expect((await client.callTool({ name: "arise_config_set", arguments: { scope: "user", ...body } })).isError).toBe(true);
    expect(approvals).toEqual([]);
    expect(calls).toEqual([]);
  } finally {
    await client.close();
  }
});

test.each([{ raw: "configVersion: 1\n" }, { value: { configVersion: 1 } }])(
  "%j cannot self-authorize a configuration replacement",
  async (body) => {
    const { client, calls } = await setup();
    try {
      expect((await client.callTool({ name: "arise_config_set", arguments: { scope: "user", ...body } })).isError).toBe(true);
      expect(calls).toEqual([]);
    } finally {
      await client.close();
    }
  },
);
