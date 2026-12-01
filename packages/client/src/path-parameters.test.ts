import { expect, test } from "bun:test";
import { Hono } from "hono";
import { createApiClient, unwrap } from "./api.js";
import { withEncodedParameters } from "./path-parameters.js";

test("typed client encodes exact namespaced identifiers once without changing query or body", async () => {
  const seen: { url: string; body: unknown }[] = [];
  const client = createApiClient("http://localhost", async (input, init) => {
    seen.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true });
  });
  const id = "owner/name:task %2F?#";
  await client.api.quests[":id"].message.$post({ param: { id }, json: { text: "unchanged /?#" } });
  expect(seen).toEqual([{ url: "http://localhost/api/quests/owner%2Fname%3Atask%20%252F%3F%23/message", body: { text: "unchanged /?#" } }]);
  expect(client.api.quests[":id"].$url({ param: { id } }).pathname).toBe("/api/quests/owner%2Fname%3Atask%20%252F%3F%23");
});

test("encoded namespace remains one route parameter and arrives as the original identifier", async () => {
  let identifier = "";
  const app = new Hono().get("/api/quests/:id", (context) => {
    identifier = context.req.param("id");
    return context.json({ ok: true });
  });
  const api = createApiClient("http://localhost", async (input, init) => app.request(input, init));
  await unwrap(api.api.quests[":id"].$get({ param: { id: "owner/name:task" } }));
  expect(identifier).toBe("owner/name:task");
});

test("empty and traversal identifiers fail before transport", async () => {
  let calls = 0;
  const api = createApiClient("http://localhost", async () => {
    calls += 1;
    return Response.json({});
  });
  for (const id of ["", ".", ".."]) {
    expect(() => api.api.quests[":id"].$get({ param: { id } })).toThrow("exact nonempty identifiers");
  }
  expect(calls).toBe(0);
});

test("parameter adapter preserves ordinary values and rejects malformed parameter values", () => {
  const fixture = withEncodedParameters({
    value: "ordinary",
    nested: { value: 3 },
    run: (input: unknown) => input,
  });
  expect(fixture.value).toBe("ordinary");
  expect(fixture.nested.value).toBe(3);
  for (const input of [undefined, null, "text", {}, { param: null }, { param: [] }]) {
    expect(fixture.run(input)).toEqual(input);
  }
  expect(() => fixture.run({ param: { id: 3 } })).toThrow("must be strings");
});
