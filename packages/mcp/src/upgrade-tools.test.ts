import { expect, test } from "bun:test";
import { setup } from "./test-fixture.js";

test("approved upgrade intent cannot invent availability on a legacy daemon or forward arbitrary release inputs", async () => {
  const f = await setup({ reply: () => new Response("arise daemon") });
  try {
    const result = await f.client.callTool({ name: "arise_upgrade_inspect", arguments: { preview: true } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: "upgrade-api-unavailable", httpStatus: 501 } });
    expect(f.calls.map((call) => call.url.pathname)).toEqual(["/api/version"]);
    const refused = await f.client.callTool({
      name: "arise_upgrade_inspect",
      arguments: { target: "1.1.0", url: "https://untrusted.invalid/release", force: true },
    });
    expect(refused.isError).toBe(true);
    expect(f.calls).toHaveLength(1);
  } finally {
    await f.client.close();
  }
});

test("upgrade mutations and network discovery are not read-only and are refused in read-only mode", async () => {
  const f = await setup({ options: { readOnly: true } });
  try {
    const tools = (await f.client.listTools()).tools;
    for (const name of ["arise_upgrade_check", "arise_upgrade_inspect", "arise_upgrade_apply", "arise_upgrade_operation_cancel"]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint).toBe(false);
    }
    for (const name of ["arise_upgrade_operation_get", "arise_upgrade_events_observe", "arise_daemon_version"]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint).toBe(true);
    }
    expect((await f.client.callTool({ name: "arise_upgrade_check", arguments: { channel: "prerelease", refresh: true } })).isError).toBe(
      true,
    );
    expect(f.calls).toEqual([]);
  } finally {
    await f.client.close();
  }
});

test("capability authentication failures retain native errors instead of claiming an absent upgrade contract", async () => {
  const f = await setup({ reply: () => Response.json({ error: "API authentication required", code: "unauthorized" }, { status: 401 }) });
  try {
    const result = await f.client.callTool({ name: "arise_capabilities", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: "unauthorized", httpStatus: 401 } });
    expect(f.calls.map((call) => call.url.pathname)).toEqual(["/api/version"]);
  } finally {
    await f.client.close();
  }
});
