import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "./api";
import { transcriptReader } from "./transcript-query";

test("unchanged transcript reuses the parsed snapshot and changed history resynchronizes", async () => {
  const tags: (string | null)[] = [];
  let count = 0;
  setHttpClient(createApiClient("http://transcript.test", async (_request, init) => {
    tags.push(new Headers(init?.headers).get("If-None-Match"));
    count++;
    if (count === 2) return new Response(null, { status: 304 });
    return Response.json({ sessions: [] }, { headers: { etag: `"${count}"` } });
  }));
  const read = transcriptReader("q");
  const first = await read();
  expect(await read()).toBe(first);
  expect(await read()).not.toBe(first);
  expect(tags).toEqual([null, '"1"', '"1"']);
});

test("conditional readers are isolated and never replace good history with a failed response", async () => {
  let count = 0;
  const tags: (string | null)[] = [];
  setHttpClient(createApiClient("http://transcript.test", async (_request, init) => {
    tags.push(new Headers(init?.headers).get("If-None-Match"));
    count++;
    if (count === 2) return Response.json({ error: "unavailable" }, { status: 503 });
    return Response.json({ sessions: [] }, { headers: { etag: '"good"' } });
  }));
  const read = transcriptReader("one");
  const first = await read();
  await expect(read()).rejects.toThrow("unavailable");
  expect(await read()).toEqual(first);
  await transcriptReader("two")();
  expect(tags).toEqual([null, '"good"', '"good"', null]);
});
