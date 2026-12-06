import { expect, test } from "bun:test";
import { setup } from "../app/test-support.js";

test("completes an approved quest and rejects a replay without changing its detail or deliveries", async () => {
  const { app, rt, engine, fake } = setup();
  const r = await app.request("/api/requests", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: rt.name, text: "add feature", source: "http", facts: { "note.mode": "x" } }),
  });
  expect(r.status).toBe(201);
  const { id, route } = (await r.json()) as { id: string; route: { by: string; rule: string } };
  expect(route).toEqual({ by: "static", rule: "0" });
  await rt.dispatcher.idle();
  const waiting = (await (await app.request(`/api/quests/${id}`)).json()) as {
    status: string;
    lane: string;
    facts: Record<string, unknown>;
    steps: { id: string; status: string }[];
  };
  expect(waiting.status).toBe("awaiting_approval");
  expect(waiting.lane).toBe("needs_you");
  expect(waiting.facts).toMatchObject({ "note.mode": "x", route: { by: "static", rule: "0" }, "route.with": {} });
  expect(waiting.steps.map((s) => s.status)).toEqual(["success", "wait", "pending"]);
  const pending = await app.request("/api/quests");
  expect(pending.status).toBe(200);
  expect(await pending.json()).toMatchObject([{ id, approvalRequest: "ship?" }]);
  const bad = await app.request(`/api/quests/${id}/decide`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ choice: "answer", note: "x" }),
  });
  expect(bad.status).toBeGreaterThanOrEqual(400);
  const decision = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ choice: "approve" }),
  };
  const approve = await app.request(`/api/quests/${id}/decide`, decision);
  expect({ status: approve.status, body: await approve.json() }).toEqual({ status: 200, body: { ok: true } });
  await rt.dispatcher.idle();
  const detail = (await (await app.request(`/api/quests/${id}`)).json()) as NonNullable<ReturnType<typeof engine.queries.detail>>;
  expect(detail).toMatchObject({ stage: "done", lane: "done" });
  expect(detail.events.filter((event) => event.kind === "approved")).toEqual([expect.objectContaining({ detail: "gate" })]);
  expect(detail.steps.map((step) => step.attempts)).toEqual([1, 1, 1]);
  const deliveries = structuredClone(fake.notes);
  expect(deliveries).toContainEqual(expect.objectContaining({ text: "shipped" }));

  const replay = await app.request(`/api/quests/${id}/decide`, decision);
  expect({ status: replay.status, body: await replay.json() }).toEqual({
    status: 409,
    body: { error: "Quest is already complete and no longer awaiting approval." },
  });
  await rt.dispatcher.idle();
  expect(await (await app.request(`/api/quests/${id}`)).json()).toEqual(detail);
  expect(fake.notes).toEqual(deliveries);

  const list = (await (await app.request("/api/quests")).json()) as unknown[];
  expect(list).toHaveLength(1);
  expect(list).toMatchObject([{ id, approvalRequest: null }]);
  expect(engine.queries.view(engine.store.quests.must(id)).lane).toBe("done");
});
