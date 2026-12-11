import { describe, expect, test } from "bun:test";
import { createEventStream, type RuntimeForm } from "@arise/sdk/ports";
import { createRuntimeForms, PendingForms } from "./forms.js";
import { fakeHost, req } from "./runtime-fixture.js";
import { createOpenCodeRuntime } from "./runtime.js";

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

const question: RuntimeForm = {
  id: "paint",
  sessionID: "ses-1",
  title: "Choose a colour",
  fields: [{ key: "colour", title: "Colour", type: "string" }],
};

function questionHost() {
  const host = fakeHost();
  const events = createEventStream<unknown>();
  const waiting = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const replies: unknown[] = [];
  Object.assign(host.event, {
    subscribe: (input: { types?: string[]; signal: AbortSignal }) => {
      if (!input.types?.includes("form.created")) return { async *[Symbol.asyncIterator]() {} };
      input.signal.addEventListener("abort", () => events.close(), { once: true });
      return events;
    },
  });
  Object.assign(host.sessions, {
    wait: async () => {
      waiting.resolve();
      await resume.promise;
    },
    interrupt: async () => resume.resolve(),
  });
  host.endpoint = {
    ...fixture().host.endpoint,
    request: Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (init?.method !== "POST") return Response.json({ data: [] });
        replies.push([new URL(String(input)).pathname, JSON.parse(String(init.body))]);
        return new Response(null, { status: 204 });
      },
      { preconnect: fetch.preconnect },
    ),
  };
  return { host, events, waiting, resume, replies };
}

test("an active run exposes questions, settles each individually and completes after reply", async () => {
  const f = questionHost();
  const runtime = await createOpenCodeRuntime({ host: f.host });
  const run = Array.fromAsync(runtime.start(req));
  const changed: string[] = [];
  const off = runtime.pendingForms.subscribe((id) => changed.push(id));
  try {
    await f.waiting.promise;
    const another = { ...question, id: "finish" };
    const external = { ...question, id: "palette" };
    f.events.emit({ type: "form.created", data: { form: question } });
    f.events.emit({ type: "form.created", data: { form: another } });
    f.events.emit({ type: "form.created", data: { form: external } });
    await Bun.sleep(0);
    expect(runtime.pendingForms.forQuest(req.questId)).toEqual([question, another, external]);
    expect(runtime.pendingForms.forQuest("other")).toEqual([]);
    f.events.emit({ type: "form.cancelled", data: { sessionID: another.sessionID, id: another.id } });
    f.events.emit({ type: "form.replied", data: { sessionID: external.sessionID, id: external.id, answer: { colour: "blue" } } });
    await Bun.sleep(0);
    expect(runtime.pendingForms.forQuest(req.questId)).toEqual([question]);
    await runtime.forms.reply({ questId: req.questId, sessionId: question.sessionID, formId: question.id, answer: { colour: "green" } });
    expect(f.replies).toEqual([["/api/session/ses-1/form/paint/reply", { answer: { colour: "green" } }]]);
    expect(runtime.pendingForms.forQuest(req.questId)).toEqual([]);
    expect(changed).toEqual(Array(6).fill(req.questId));
    f.resume.resolve();
    expect(await run).toContainEqual(expect.objectContaining({ type: "result", status: "completed" }));
  } finally {
    off();
    f.resume.resolve();
    await run;
    await runtime.close();
  }
});

test("interrupt removes outstanding forms and stale events from the ended session", async () => {
  const f = questionHost();
  const runtime = await createOpenCodeRuntime({ host: f.host });
  const run = Array.fromAsync(runtime.start(req));
  try {
    await f.waiting.promise;
    f.events.emit({ type: "form.created", data: { form: question } });
    await Bun.sleep(0);
    expect(runtime.pendingForms.forQuest(req.questId)).toEqual([question]);
    await runtime.abort(req.runId);
    f.events.emit({ type: "form.created", data: { form: question } });
    await run;
    expect(runtime.pendingForms.forQuest(req.questId)).toEqual([]);
  } finally {
    f.resume.resolve();
    await run;
    await runtime.close();
  }
});

test("reconciliation adds missed questions and ignores a snapshot that raced a reply", async () => {
  const snapshot = Promise.withResolvers<RuntimeForm[]>();
  let reads = 0;
  const pending = new PendingForms(
    async () => (++reads === 1 ? snapshot.promise : [question]),
    () => {},
  );
  const stop = pending.track("quest", question.sessionID);
  try {
    pending.open(question);
    pending.settle(question.sessionID, question.id);
    snapshot.resolve([question]);
    await Bun.sleep(0);
    expect(pending.forQuest("quest")).toEqual([]);
    pending.reconcile();
    await Bun.sleep(0);
    expect(pending.forQuest("quest")).toEqual([question]);
    stop();
    expect(pending.forQuest("quest")).toEqual([]);
  } finally {
    pending.close();
  }
});
