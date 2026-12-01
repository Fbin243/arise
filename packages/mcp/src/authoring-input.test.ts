import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";
import type { ApprovalRequest } from "./tools.js";

const families = [
  { name: "arise_guardrail_save", identity: { id: "fixture" }, path: "/api/guardrails/fixture" },
  { name: "arise_registry_save", identity: { kind: "agents", id: "fixture" }, path: "/api/agents/fixture" },
  { name: "arise_definition_save", identity: { kind: "watchers", id: "fixture" }, path: "/api/definitions/watchers/fixture" },
];

for (const family of families) {
  test.each([
    {},
    { raw: "id: fixture\n", value: {} },
    { raw: false },
    { value: [] },
    { raw: "id: fixture\n", repo: "unexpected" },
    { raw: "id: fixture\n", scope: "project" },
  ])(`${family.name} validates variant/scope before requesting approval: %j`, async (body) => {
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
      const input = { ...family.identity, scope: "user", ...body };
      expect((await client.callTool({ name: family.name, arguments: input })).isError).toBe(true);
      expect(approvals).toEqual([]);
      expect(calls).toEqual([]);
    } finally {
      await client.close();
    }
  });

  test.each([{ raw: "id: fixture\nnested: [false, 0, null, '']\n" }, { value: { nested: [false, 0, null, ""], empty: {} } }])(
    `${family.name} retains complete raw/value transport bodies: %j`,
    async (body) => {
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
        const input = { ...family.identity, scope: "project", repo: "/exact/a & b/雪", ...body };
        expect((await client.callTool({ name: family.name, arguments: input })).isError).not.toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url.pathname).toBe(family.path);
        expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({ scope: "project", repo: "/exact/a & b/雪" });
        expect(calls[0]?.body).toEqual(body);
        expect(approvals[0]?.input).toEqual(input);
      } finally {
        await client.close();
      }
    },
  );
}

test.each(["pipelines", "skills"])("registry %s cannot request agent-only system approval", async (kind) => {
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
    const input = { kind, id: "fixture", scope: "user", value: {}, system: "agent-only" };
    expect((await client.callTool({ name: "arise_registry_save", arguments: input })).isError).toBe(true);
    expect(approvals).toEqual([]);
    expect(calls).toEqual([]);
  } finally {
    await client.close();
  }
});
