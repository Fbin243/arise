import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

const secretRef = "secret:1234567890abcdef";

it.each(["step", "cron", "webhook", "notify", "watch", "guardrail", "route"])(
  "tests %s scripts with the complete execution body",
  async (kind) => {
    const output = { ok: true, result: { kind, accepted: true }, elapsed: 0.1 };
    const { client, calls } = await setup({ options: { approve: async () => true }, reply: () => Response.json(output) });
    try {
      const body = { run: "script.sh", kind, repo: "repo", args: ["a", "b"], timeoutSec: 20, input: { event: "test" } };
      const result = await client.callTool({ name: "arise_script_test", arguments: body });
      expect(result.structuredContent).toEqual({ data: output });
      expect(calls[0]?.url.pathname).toBe("/api/scripts/test");
      expect(calls[0]?.body).toEqual(body);
      expect(calls[0]?.method).toBe("POST");
    } finally {
      await client.close();
    }
  },
);

it.each([
  { run: "a", kind: "step", env: { KEY: "literal-value" } },
  { run: "a", kind: "step", env: { KEY: "/private/file" } },
  { run: "a", kind: "step", timeoutSec: 0 },
  { run: "a", kind: "step", timeoutSec: 301 },
  { run: "a", kind: "step", env: { "BAD-NAME": secretRef } },
  { run: "a", kind: "other" },
])("rejects invalid script arguments without HTTP %#", async (args) => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    expect((await client.callTool({ name: "arise_script_test", arguments: args })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});

it("resolves one-use private environment references only after approval and withholds execution output", async () => {
  const secret = "fixture-private-env";
  const { client, calls } = await setup({
    options: { approve: async () => true, consumeSecret: async () => secret },
    reply: () => Response.json({ ok: true, result: { kind: "step", output: secret }, stdout: secret, stderr: secret }),
  });
  try {
    const args = { run: "a", kind: "step", env: { KEY: secretRef } };
    const result = await client.callTool({ name: "arise_script_test", arguments: args });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ data: { ok: true, sensitive: true } });
    expect(calls[0]?.body).toEqual({ run: "a", kind: "step", env: { KEY: secret } });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect((await client.callTool({ name: "arise_key_set", arguments: { name: "KEY", secretRef } })).isError).toBe(true);
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});

it.each([false, true])("fails closed without private broker (approval %s)", async (approved) => {
  const { client, calls } = await setup({ options: { approve: async () => approved } });
  try {
    expect(
      (await client.callTool({ name: "arise_script_test", arguments: { run: "a", kind: "step", env: { KEY: secretRef } } })).isError,
    ).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});

it("does not reflect private script errors", async () => {
  const secret = "private-environment";
  const { client } = await setup({
    options: { approve: async () => true, consumeSecret: async () => secret },
    reply: () => Response.json({ error: secret, reasons: [secret] }, { status: 422 }),
  });
  try {
    const result = await client.callTool({ name: "arise_script_test", arguments: { run: "a", kind: "step", env: { KEY: secretRef } } });
    expect(result.structuredContent).toMatchObject({ error: { httpStatus: 422 } });
    expect(JSON.stringify(result)).not.toContain(secret);
  } finally {
    await client.close();
  }
});
