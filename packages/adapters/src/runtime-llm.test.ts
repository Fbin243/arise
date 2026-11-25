import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import { LLM_RUNTIME_CAPS, type AgentStartRequest } from "@arise/sdk/ports";
import { resolveLlmModel } from "./llm-model.js";
import { createLlmRuntime } from "./runtime-llm.js";

const binding = { system: "", permissions: { workspace: "read" as const }, skills: [], tools: [], mcps: [] };

const req: AgentStartRequest = {
  runId: "r1",
  questId: "q",
  directory: "/tmp",
  agent: "router",
  model: "test/fake",
  prompt: "classify this",
  binding,
};

test("streams conversation text from a fake completer", async () => {
  const runtime = createLlmRuntime({ complete: async () => "hello from llm" });
  expect(runtime.id).toBe("llm");
  expect(runtime.capabilities).toEqual(LLM_RUNTIME_CAPS);
  await expect(collectAgentRun(runtime, req)).resolves.toMatchObject({ text: "hello from llm", sessionId: "r1" });
});

test("serializes structured output from a fake object completer", async () => {
  const runtime = createLlmRuntime({
    complete: async () => "",
    completeObject: async () => ({ label: "docs" }),
  });
  const result = await collectAgentRun(runtime, { ...req, outputSchema: { type: "object", properties: { label: { type: "string" } } } });
  expect(JSON.parse(result.text)).toEqual({ label: "docs" });
});

test("emits an error event when no model can be resolved", async () => {
  const runtime = createLlmRuntime();
  await expect(collectAgentRun(runtime, req)).rejects.toThrow("cannot resolve model");
});

test("abort drops an in-flight run id", async () => {
  const runtime = createLlmRuntime({ complete: async () => "x" });
  await runtime.abort("missing");
  const result = await collectAgentRun(runtime, req);
  expect(result.text).toBe("x");
});

test("abort mid-stream cancels the upstream http request", async () => {
  let started!: () => void;
  const streaming = new Promise<void>((resolve) => {
    started = resolve;
  });
  let cancelled!: () => void;
  const closed = new Promise<void>((resolve) => {
    cancelled = resolve;
  });
  const encoder = new TextEncoder();
  const chunk = (text: string): Uint8Array =>
    encoder.encode(
      `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`,
    );
  const server = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(chunk("hello"));
            started();
          },
          cancel() {
            cancelled();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
  });
  try {
    const runtime = createLlmRuntime({
      resolveModel: (ref) => resolveLlmModel(ref, { test: { baseURL: `http://127.0.0.1:${server.port}/v1` } }, () => undefined),
    });
    const events: string[] = [];
    const run = (async () => {
      for await (const event of runtime.start(req)) events.push(event.type === "error" ? `error:${event.message}` : event.type);
    })();
    await streaming;
    await new Promise((resolve) => setTimeout(resolve, 50));
    await runtime.abort(req.runId);
    await closed;
    await run;
    expect(events.at(-2)).toBe("error:aborted");
    expect(events.at(-1)).toBe("done");
  } finally {
    await server.stop(true);
  }
});
