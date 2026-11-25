import { generateObject, jsonSchema, streamText } from "ai";
import type { AgentEvent, AgentRuntime, AgentStartRequest } from "@arise/sdk/ports";
import { LLM_RUNTIME_CAPS } from "@arise/sdk/ports";

type LanguageModel = Parameters<typeof streamText>[0]["model"];

export interface LlmRuntimeOptions {
  model?: LanguageModel;
  resolveModel?: (ref: string) => LanguageModel;
  complete?: (prompt: string, model: string) => Promise<string>;
  completeObject?: (prompt: string, model: string, schema: Record<string, unknown>) => Promise<unknown>;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function modelOf(opts: LlmRuntimeOptions, ref: string): LanguageModel {
  if (opts.resolveModel !== undefined) return opts.resolveModel(ref);
  if (opts.model !== undefined) return opts.model;
  throw new Error(`llm runtime cannot resolve model ${ref}`);
}

async function* fromComplete(opts: LlmRuntimeOptions, req: AgentStartRequest): AsyncIterable<AgentEvent> {
  const completeObject = opts.completeObject;
  if (req.outputSchema !== undefined && completeObject !== undefined) {
    const object = await completeObject(req.prompt, req.model, req.outputSchema);
    yield { type: "text", text: JSON.stringify(object) };
    return;
  }
  const complete = opts.complete;
  if (complete === undefined) throw new Error("llm runtime has no complete function");
  yield { type: "text", text: await complete(req.prompt, req.model) };
}

async function* fromSdk(opts: LlmRuntimeOptions, req: AgentStartRequest, abortSignal: AbortSignal): AsyncIterable<AgentEvent> {
  const model = modelOf(opts, req.model);
  if (req.outputSchema !== undefined) {
    const result = await generateObject({ model, schema: jsonSchema(req.outputSchema), prompt: req.prompt, abortSignal });
    yield { type: "text", text: JSON.stringify(result.object) };
    const usage = result.usage;
    yield { type: "cost", usd: 0, tokens: (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) };
    return;
  }
  const result = streamText({ model, prompt: req.prompt, abortSignal });
  for await (const delta of result.textStream) yield { type: "text", text: delta };
  if (abortSignal.aborted) return;
  const usage = await result.usage;
  yield { type: "cost", usd: 0, tokens: (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) };
}

export function createLlmRuntime(opts: LlmRuntimeOptions = {}): AgentRuntime {
  const runs = new Map<string, AbortController>();
  return {
    id: "llm",
    capabilities: LLM_RUNTIME_CAPS,
    async *start(req: AgentStartRequest): AsyncIterable<AgentEvent> {
      const controller = new AbortController();
      runs.set(req.runId, controller);
      try {
        if (opts.complete !== undefined || opts.completeObject !== undefined) yield* fromComplete(opts, req);
        else yield* fromSdk(opts, req, controller.signal);
        if (!runs.has(req.runId)) yield { type: "error", message: "aborted" };
        yield { type: "done", runId: req.runId };
      } catch (err) {
        yield { type: "error", message: errorText(err) };
        yield { type: "done", runId: req.runId };
      } finally {
        runs.delete(req.runId);
      }
    },
    abort(runId) {
      runs.get(runId)?.abort();
      runs.delete(runId);
      return Promise.resolve();
    },
  };
}
