import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

const secretRef = "secret:1234567890abcdef";
const privateUrl = "https://private.invalid/auth?token=fixture-secret";
const privateText = "private-auth-diagnostics";

it.each([
  ["arise_provider_key_set", { id: "p", secretRef }, "/providers/p/key", { key: privateText }, { ok: true, reflected: privateText }],
  [
    "arise_provider_oauth_start",
    { id: "p", methodId: "m" },
    "/providers/p/oauth",
    { methodId: "m" },
    { attemptId: "a", url: privateUrl, instructions: privateText, needsCode: true },
  ],
  [
    "arise_provider_oauth_complete",
    { id: "p", attempt: "a", codeRef: secretRef },
    "/providers/p/oauth/a/complete",
    { code: privateText },
    { ok: true, reflected: privateText },
  ],
  ["arise_provider_oauth_complete", { id: "p", attempt: "a" }, "/providers/p/oauth/a/complete", {}, { ok: true }],
  [
    "arise_provider_connect",
    { id: "p", kind: "key", methodId: "m", keyRef: secretRef, label: "label", replaceProfile: "old" },
    "/providers/p/connect",
    { kind: "key", methodId: "m", key: privateText, label: "label", replaceProfile: "old" },
    { attempt: null, reflected: privateText },
  ],
  [
    "arise_provider_connect",
    { id: "p", kind: "oauth", methodId: "m" },
    "/providers/p/connect",
    { kind: "oauth", methodId: "m" },
    { attempt: { kind: "oauth", attemptId: "a", url: privateUrl, instructions: privateText } },
  ],
  [
    "arise_provider_connect",
    { id: "p", kind: "command", methodId: "m" },
    "/providers/p/connect",
    { kind: "command", methodId: "m" },
    { attempt: { kind: "command", attemptId: "a", url: privateUrl } },
  ],
  [
    "arise_provider_connect",
    { id: "p", kind: "external", methodId: "m", answerRef: secretRef },
    "/providers/p/connect",
    { kind: "external", methodId: "m", answer: { token: privateText } },
    { attempt: null },
  ],
] as const)("%s preserves private transport without exposing private results", async (...[name, args, path, body, response]) => {
  const { client, calls } = await setup({
    options: {
      approve: async () => true,
      consumeSecret: async () => ("kind" in args && args.kind === "external" ? JSON.stringify({ token: privateText }) : privateText),
    },
    reply: () => Response.json(response),
  });
  try {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).not.toBe(true);
    expect(calls[0]?.url.pathname).toBe(`/api${path}`);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toEqual(body);
    expect(JSON.stringify(result)).not.toContain(privateText);
    expect(JSON.stringify(result)).not.toContain(privateUrl);
  } finally {
    await client.close();
  }
});

it.each([
  ["arise_provider_oauth_status", { id: "p", attempt: "a" }],
  ["arise_provider_connection_get", { id: "p", kind: "command", attempt: "a" }],
] as const)("%s strips authentication URLs and diagnostics", async (name, args) => {
  const { client } = await setup({ reply: () => Response.json({ status: "pending", url: privateUrl, message: privateText }) });
  try {
    const result = await client.callTool({ name, arguments: args });
    expect(result.structuredContent).toMatchObject({ data: { status: "pending", actionNeeded: true } });
    expect(JSON.stringify(result)).not.toContain(privateUrl);
    expect(JSON.stringify(result)).not.toContain(privateText);
  } finally {
    await client.close();
  }
});

it.each([
  ["arise_provider_key_set", { id: "p", key: privateText }],
  ["arise_provider_connect", { id: "p", kind: "key", methodId: "m", key: privateText }],
  ["arise_provider_connect", { id: "p", kind: "external", methodId: "m", answer: { token: privateText } }],
  ["arise_provider_connect", { id: "p", kind: "key", methodId: "m" }],
  ["arise_provider_connect", { id: "p", kind: "oauth", methodId: "m", keyRef: secretRef }],
  ["arise_provider_oauth_complete", { id: "p", attempt: "a", code: privateText }],
] as const)("%s rejects literal private input or mismatched references", async (name, args) => {
  const { client, calls } = await setup({ options: { approve: async () => true, consumeSecret: async () => privateText } });
  try {
    expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});

it.each([401, 403, 422, 501])("sanitizes HTTP %s authentication failures", async (httpStatus) => {
  const { client, calls } = await setup({
    options: { approve: async () => true },
    reply: () => Response.json({ error: privateText, url: privateUrl, reasons: [privateText] }, { status: httpStatus }),
  });
  try {
    const result = await client.callTool({ name: "arise_provider_oauth_start", arguments: { id: "p", methodId: "m" } });
    expect(result.structuredContent).toMatchObject({ error: { httpStatus } });
    expect(JSON.stringify(result)).not.toContain(privateText);
    expect(JSON.stringify(result)).not.toContain(privateUrl);
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});

it("does not consume private references before trusted approval", async () => {
  let consumed = 0;
  const { client, calls } = await setup({
    options: {
      consumeSecret: async () => {
        consumed += 1;
        return privateText;
      },
    },
  });
  try {
    expect((await client.callTool({ name: "arise_provider_key_set", arguments: { id: "p", secretRef } })).isError).toBe(true);
    expect(consumed).toBe(0);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});
