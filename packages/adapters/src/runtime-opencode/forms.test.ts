import { describe, expect, test } from "bun:test";
import { createRuntimeForms } from "./forms.js";

function fixture(status = 200) {
  const calls: { url: string; body: string | undefined }[] = [];
  const endpoint = {
    url: "http://runtime",
    headers: { authorization: "private" },
    request: Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        calls.push({ url: String(input), body: typeof init?.body === "string" ? init.body : undefined });
        return new Response(status === 204 ? null : JSON.stringify({ data: [] }), { status });
      },
      { preconnect: fetch.preconnect },
    ),
  };
  const host = { endpoint, sessions: { get: async () => ({ metadata: { questId: "q" } }) } };
  return { host, calls, forms: createRuntimeForms(host) };
}

describe("runtime forms", () => {
  test("checks ownership before sending private requests", async () => {
    const f = fixture();
    await expect(f.forms.list("other", "s")).rejects.toThrow();
    expect(f.calls).toEqual([]);
  });

  test("lists persisted pending forms from the runtime", async () => {
    const f = fixture();
    expect(await f.forms.list("q", "s")).toEqual([]);
    expect(f.calls[0]?.url).toBe("http://runtime/api/session/s/form");
  });

  test("replies to the exact session form with structured answers", async () => {
    const f = fixture(204);
    await f.forms.reply({ questId: "q", sessionId: "s", formId: "f", answer: { q0: "yes" } });
    expect(f.calls).toEqual([{ url: "http://runtime/api/session/s/form/f/reply", body: '{"answer":{"q0":"yes"}}' }]);
  });

  test("does not conceal duplicate or cancelled replies", async () => {
    const f = fixture(409);
    await expect(f.forms.reply({ questId: "q", sessionId: "s", formId: "f", answer: {} })).rejects.toMatchObject({ status: 409 });
    expect(f.calls).toHaveLength(1);
  });
});
