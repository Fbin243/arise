import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";
import type { ApprovalRequest } from "./tools.js";

const signals = [
  { kind: "decide", choice: "answer", note: "" },
  { kind: "message", text: "guide" },
  { kind: "resume" },
  { kind: "stop", reason: "" },
] as const;

for (const name of ["arise_request_submit", "arise_route_test"]) {
  test.each([null, false, 0, "", [], {}].map((body) => ({ body })))(
    `${name} retains explicit JSON body %j and nested approval isolation`,
    async ({ body }) => {
      const input = {
        text: "task",
        source: "fixture",
        labels: { constructor: "literal", empty: "" },
        headers: { "x-fixture": "a/b", empty: "" },
        query: { value: "雪?x=1&y=2" },
        facts: { nested: { values: [0, false, null, ""] } },
        body,
      };
      const approvals: ApprovalRequest[] = [];
      const { client, calls } = await setup({
        options: {
          approve: async (request) => {
            approvals.push(structuredClone(request));
            const facts = request.input["facts"];
            if (typeof facts === "object" && facts !== null) Object.assign(facts, { nested: "changed by fixture" });
            return true;
          },
        },
      });
      try {
        expect((await client.callTool({ name, arguments: input })).isError).not.toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.body).toEqual(input);
        expect(approvals[0]?.input).toEqual(input);
        expect(approvals[0]?.target).toBe("http://127.0.0.1:7777");
      } finally {
        await client.close();
      }
    },
  );

  test.each([
    { labels: { nested: {} } },
    { headers: { values: ["one"] } },
    { query: { count: 1 } },
    { facts: [] },
    { facts: null },
    { confirm: true },
  ])(`${name} refuses malformed nested fields %j before HTTP or approval`, async (extra) => {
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
      expect((await client.callTool({ name, arguments: { text: "task", ...extra } })).isError).toBe(true);
      expect(calls).toEqual([]);
      expect(approvals).toEqual([]);
    } finally {
      await client.close();
    }
  });
}

test.each(signals)("signal $kind rejects a contradictory nested quest before approval or HTTP", async (signal) => {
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
    const result = await client.callTool({
      name: "arise_quest_signal",
      arguments: { id: "exact-target", signal: { ...signal, quest: "different-target" } },
    });
    expect(result.isError).toBe(true);
    expect(approvals).toEqual([]);
    expect(calls).toEqual([]);
  } finally {
    await client.close();
  }
});

test.each(signals)("signal $kind retains matching and omitted nested quest", async (signal) => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    for (const extra of [{}, { quest: "exact/target" }]) {
      const body = { ...signal, ...extra };
      const result = await client.callTool({ name: "arise_quest_signal", arguments: { id: "exact/target", signal: body } });
      expect(result.isError).not.toBe(true);
      expect(calls.at(-1)?.url.pathname).toBe("/api/quests/exact%2Ftarget/signal");
      expect(calls.at(-1)?.body).toEqual(body);
    }
  } finally {
    await client.close();
  }
});

test.each([
  { kind: "decide", choice: "answer", confirm: true },
  { kind: "message", text: ["guide"] },
  { kind: "resume", extra: {} },
  { kind: "stop", reason: { text: "stop" } },
])("signal rejects malformed nested input %j without approval", async (signal) => {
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
    expect((await client.callTool({ name: "arise_quest_signal", arguments: { id: "q", signal } })).isError).toBe(true);
    expect(approvals).toEqual([]);
    expect(calls).toEqual([]);
  } finally {
    await client.close();
  }
});
