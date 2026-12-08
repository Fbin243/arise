import { describe, expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

describe("MCP structured surface", () => {
  it("lists canonical families, aliases, executable input and output schemas and risk hints", async () => {
    const { client } = await setup();
    try {
      const tools = (await client.listTools()).tools;
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          "arise_system_health",
          "arise_system_status",
          "arise_quest_get",
          "arise_status",
          "arise_logs",
          "arise_registry_set_enabled",
          "arise_guardrail_test",
          "arise_agent_ask",
          "arise_worktree_use",
          "arise_runtime_form_reply",
          "arise_watch_add",
          "arise_pipeline_run",
          "arise_approve",
          "arise_retry",
        ]),
      );
      expect(tools.every((tool) => tool.outputSchema?.type === "object")).toBe(true);
      expect(tools.find((tool) => tool.name === "arise_registry_test")?.annotations?.readOnlyHint).toBe(false);
      expect(tools.find((tool) => tool.name === "arise_quest_restart")?.annotations?.destructiveHint).toBe(true);
      expect(tools.some((tool) => tool.name.includes("http"))).toBe(false);
    } finally {
      await client.close();
    }
  });

  it("retains status/log aliases, full quest data and exact once-encoded IDs", async () => {
    const { client, calls } = await setup();
    try {
      const listed = await client.callTool({ name: "arise_status", arguments: {} });
      expect(listed.structuredContent).toEqual({ data: [{ id: "12345678-full/quest", facts: { answer: 42 } }] });
      const shown = await client.callTool({ name: "arise_show", arguments: { id: "1234" } });
      expect(shown.structuredContent).toEqual({ data: { id: "12345678-full/quest", facts: { answer: 42 } } });
      expect(calls.at(-1)?.url.pathname).toBe("/api/quests/12345678-full%2Fquest");
      await client.callTool({ name: "arise_logs", arguments: { id: "1234" } });
      expect(calls.at(-1)?.url.pathname).toBe("/api/quests/12345678-full%2Fquest/activity");
      await client.callTool({ name: "arise_quest_get", arguments: { id: "a/%2F:b?#" } });
      expect(calls.at(-1)?.url.pathname).toBe("/api/quests/a%2F%252F%3Ab%3F%23");
    } finally {
      await client.close();
    }
  });

  it.each([
    ["arise_system_resume", {}],
    ["arise_janitor_dry_run", {}],
    ["arise_janitor_run", {}],
    ["arise_daemon_restart", {}],
    ["arise_quest_restart", { id: "q", fromStart: true }],
    ["arise_quest_decide", { id: "q", choice: "approve" }],
    ["arise_runtime_form_reply", { id: "q", session: "s", form: "f", answer: { approve: true } }],
    ["arise_worktree_use", { id: "q", target: "main", confirm: true }],
    ["arise_request_submit", { text: "task", source: "mcp" }],
    ["arise_route_test", { text: "task", source: "mcp" }],
    ["arise_agent_ask", { quest: "q", agent: "a", message: "question", key: "k" }],
    ["arise_registry_test", { kind: "tools", id: "execute", input: { args: ["run"] } }],
    ["arise_registry_save", { kind: "agents", id: "a", scope: "user", raw: "x" }],
    ["arise_registry_set_enabled", { kind: "cron", id: "timer", scope: "user", enabled: true }],
    ["arise_registry_delete", { kind: "pipelines", id: "p", scope: "user" }],
    ["arise_watch_add", { watcher: "poller" }],
    ["arise_cron_run", { id: "job" }],
  ])("is refused in read-only mode: %s", async (name, args) => {
    const { client, calls } = await setup({ options: { readOnly: true } });
    try {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ error: { httpStatus: 403 } });
      expect(calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it("maps janitor preview and apply to their explicit HTTP operations", async () => {
    const { client, calls } = await setup();
    try {
      for (const name of ["arise_janitor_dry_run", "arise_janitor_run"]) {
        expect((await client.callTool({ name, arguments: {} })).isError).not.toBe(true);
      }
      expect(calls.map((call) => [call.method, call.url.pathname])).toEqual([
        ["POST", "/api/janitor/dry-run"],
        ["POST", "/api/janitor/run"],
      ]);
    } finally {
      await client.close();
    }
  });

  it("keeps explicit emergency stop available even in read-only mode", async () => {
    const { client, calls } = await setup({ options: { readOnly: true } });
    try {
      expect((await client.callTool({ name: "arise_stop_all", arguments: {} })).isError).not.toBe(true);
      expect(calls.at(-1)?.url.pathname).toBe("/api/stop");
      expect((await client.callTool({ name: "arise_quest_stop", arguments: { id: "q", reason: "emergency" } })).isError).not.toBe(true);
      expect(calls.at(-1)?.body).toEqual({ reason: "emergency" });
    } finally {
      await client.close();
    }
  });

  it("rejects unknown confirmation fields and incomplete request/dialogue/forms inputs before HTTP", async () => {
    const { client, calls } = await setup();
    try {
      for (const call of [
        { name: "arise_quest_decide", arguments: { id: "q", choice: "approve", confirm: true } },
        { name: "arise_request_submit", arguments: { source: "mcp" } },
        { name: "arise_agent_ask", arguments: { quest: "q", message: "message", key: "key" } },
        { name: "arise_runtime_form_reply", arguments: { id: "q", session: "s", form: "f" } },
      ]) {
        expect((await client.callTool(call)).isError).toBe(true);
      }
      expect(calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });

  it.each([401, 403, 409, 422, 501])("retains structured HTTP %s details and never retries", async (status) => {
    const { client, calls } = await setup({
      reply: () =>
        Response.json(
          { error: "refused", needsConfirm: true, reasons: ["dirty"], suggestions: ["choose route"], problems: ["invalid"] },
          { status },
        ),
    });
    try {
      const result = await client.callTool({ name: "arise_system_status", arguments: {} });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { httpStatus: status, needsConfirm: true, reasons: ["dirty"], suggestions: ["choose route"], problems: ["invalid"] },
      });
      expect(calls).toHaveLength(1);
    } finally {
      await client.close();
    }
  });
});
