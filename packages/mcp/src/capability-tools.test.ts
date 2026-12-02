import { expect, test } from "bun:test";
import { agentSurface } from "@arise/client";
import { setup } from "./test-fixture.js";

test("every catalog operation has a real registered named MCP mapping", async () => {
  const { client } = await setup();
  try {
    const tools = await client.listTools();
    const names = new Set(tools.tools.map((tool) => tool.name));
    for (const operation of Object.keys(agentSurface)) {
      const name = `arise_${operation.replace(/^registry_(agents|skills|tools|mcps|pipelines|cron|webhooks|channels|triggers)_/, "registry_")}`;
      expect(names.has(name)).toBe(true);
    }
    const result = await client.callTool({ name: "arise_capabilities", arguments: {} });
    expect(result.structuredContent).toMatchObject({ data: { operations: expect.any(Array), approval: expect.any(String) } });
    expect(JSON.stringify(result)).toContain("nested_file_authoring");
  } finally {
    await client.close();
  }
});

test("dashboard login requires trusted approval and private output before any HTTP request", async () => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    expect((await client.callTool({ name: "arise_dashboard_login", arguments: {} })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});

test("step output reads the recorded output through the daemon endpoint", async () => {
  const data = { text: `${"x".repeat(4001)}TAIL`, reference: "/home/quests/q/outputs/version.txt" };
  const { client, calls } = await setup({ reply: () => Response.json(data) });
  try {
    const result = await client.callTool({ name: "arise_step_output", arguments: { id: "q", step: "build" } });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ data });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url.pathname).toBe("/api/quests/q/steps/build/output");
    expect(calls[0]?.url.search).toBe("");
  } finally {
    await client.close();
  }
});

test("private login delivery never returns the one-use link in ordinary tool output", async () => {
  const received: unknown[] = [];
  const { client } = await setup({
    options: {
      approve: async () => true,
      target: "http://localhost:7777",
      deliverPrivate: async (request) => {
        received.push(request);
      },
    },
    reply: () => Response.json({ path: "/auth?token=private-login-fixture" }),
  });
  try {
    const result = await client.callTool({ name: "arise_dashboard_login", arguments: {} });
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).not.toContain("private-login-fixture");
    expect(received).toEqual([
      { operation: "dashboard_login", target: "http://localhost:7777", value: { path: "/auth?token=private-login-fixture" } },
    ]);
  } finally {
    await client.close();
  }
});
