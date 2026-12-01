import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

it.each([
  ["arise_definition_list", { kind: "actions", scope: "project", repo: "r", limit: 17 }, "GET", "/definitions/actions", undefined],
  ["arise_definition_get", { kind: "events", scope: "user", id: "my-event" }, "GET", "/definitions/events/my-event", undefined],
  [
    "arise_definition_save",
    { kind: "watchers", scope: "user", id: "w", raw: "key: value" },
    "PUT",
    "/definitions/watchers/w",
    { raw: "key: value" },
  ],
  [
    "arise_definition_save",
    { kind: "actions", scope: "user", id: "a", value: { command: "x" } },
    "PUT",
    "/definitions/actions/a",
    { value: { command: "x" } },
  ],
  ["arise_definition_delete", { kind: "events", scope: "user", id: "e" }, "DELETE", "/definitions/events/e", undefined],
  ["arise_script_file_list", { scope: "user", limit: 19 }, "GET", "/script-files", undefined],
  ["arise_script_file_get", { scope: "user", id: "x.ts" }, "GET", "/script-files/x.ts", undefined],
  [
    "arise_script_file_save",
    { scope: "user", id: "x.sh", content: "echo test", executable: true },
    "PUT",
    "/script-files/x.sh",
    { content: "echo test", executable: true },
  ],
  ["arise_script_file_delete", { scope: "user", id: "x.ts" }, "DELETE", "/script-files/x.ts", undefined],
] as const)("%s preserves authoring scope and body", async (...[name, args, method, path, body]) => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).not.toBe(true);
    expect(calls.at(-1)?.method).toBe(method);
    expect(calls.at(-1)?.url.pathname).toBe(`/api${path}`);
    expect(calls.at(-1)?.url.searchParams.get("scope")).toBe(args.scope);
    expect(calls.at(-1)?.body).toEqual(body);
  } finally {
    await client.close();
  }
});

it.each([
  ["arise_script_file_get", { scope: "user", id: "../x.ts" }],
  ["arise_script_file_get", { scope: "user", id: "%2e.ts" }],
  ["arise_script_file_get", { scope: "project", id: "x.ts" }],
  ["arise_script_file_get", { scope: "user", repo: "r", id: "x.ts" }],
  ["arise_definition_save", { scope: "user", kind: "actions", id: "a" }],
  ["arise_definition_save", { scope: "user", kind: "actions", id: "a", raw: "", value: {} }],
  ["arise_script_file_list", { scope: "user", limit: 201 }],
] as const)("%s rejects unsafe authoring input before HTTP", async (name, args) => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});

it.each([
  ["arise_definition_save", { scope: "user", kind: "actions", id: "a", value: {} }],
  ["arise_definition_delete", { scope: "user", kind: "events", id: "e" }],
  ["arise_script_file_save", { scope: "user", id: "x.ts", content: "x", executable: true }],
  ["arise_script_file_delete", { scope: "user", id: "x.ts" }],
] as const)("%s requires independent approval", async (name, args) => {
  const { client, calls } = await setup();
  try {
    expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});
