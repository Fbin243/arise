import { expect, test } from "bun:test";
import { parseFrames, subscribeEvents } from "./events.js";

test("parseFrames splits complete frames and keeps the partial rest", () => {
  const { frames, rest } = parseFrames('event: ready\ndata: {}\n\nevent: change\ndata: [{"seq":1}]\n\nevent: ping\ndata: {');
  expect(frames).toEqual([
    { event: "ready", data: "{}" },
    { event: "change", data: '[{"seq":1}]' },
  ]);
  expect(rest).toBe("event: ping\ndata: {");
  expect(parseFrames("data: x\n\n").frames).toEqual([]);
});

function sse(text: string): Response {
  return new Response(text, { headers: { "content-type": "text/event-stream" } });
}

test("subscribeEvents dispatches change and activity frames and reconnects after the stream ends", async () => {
  const changes: number[] = [];
  const lines: string[] = [];
  let calls = 0;
  const fetcher = (): Promise<Response> => {
    calls += 1;
    const change = `event: change\ndata: ${JSON.stringify([{ seq: calls, entity: "quests", entity_id: "q", op: "update", ts: 1, questId: "q" }])}\n\n`;
    const activity = `event: activity\ndata: ${JSON.stringify({ questId: "q", agent: "a", kind: "text", text: `t${String(calls)}`, ts: 1 })}\n\n`;
    return Promise.resolve(sse(`event: ready\ndata: {}\n\n${change}${activity}`));
  };
  const off = subscribeEvents(
    "http://x/",
    { change: (c) => changes.push(...c.map((x) => x.seq)), activity: (l) => lines.push(l.text) },
    { fetcher, retryMs: 1 },
  );
  for (let i = 0; i < 200 && calls < 3; i++) await new Promise((r) => setTimeout(r, 5));
  off();
  expect(calls).toBeGreaterThanOrEqual(3);
  expect(changes.slice(0, 3)).toEqual([1, 2, 3]);
  expect(lines.slice(0, 3)).toEqual(["t1", "t2", "t3"]);
});

test("subscribeEvents reports failures and stops once unsubscribed", async () => {
  const errors: string[] = [];
  let calls = 0;
  const fetcher = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(new Response("nope", { status: 503 }));
  };
  const off = subscribeEvents("http://x", { error: (m) => errors.push(m) }, { fetcher, retryMs: 1 });
  for (let i = 0; i < 100 && errors.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  off();
  const seen = calls;
  await new Promise((r) => setTimeout(r, 20));
  expect(errors[0]).toContain("HTTP 503");
  expect(calls).toBe(seen);
});
