import type { streamText } from "ai";
import type { AgentEvent, AgentRuntime, AgentStartRequest } from "@arise/sdk/ports";
import { LLM_RUNTIME_CAPS } from "@arise/sdk/ports";
import { llmCostUsd, providerOf, type LlmPricing } from "./llm-pricing.js";

type LanguageModel = Parameters<typeof streamText>[0]["model"];

export interface LlmRuntimeOptions {
  model?: LanguageModel;
  resolveModel?: (ref: string) => LanguageModel | Promise<LanguageModel>;
  complete?: (prompt: string, model: string) => Promise<string>;
  pricing?: (ref: string) => LlmPricing | undefined;
  warn?: (message: string) => void;
  completeObject?: (prompt: string, model: string, schema: Record<string, unknown>) => Promise<unknown>;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function modelOf(opts: LlmRuntimeOptions, ref: string): LanguageModel | Promise<LanguageModel> {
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

function costEvent(
  opts: LlmRuntimeOptions,
  ref: string,
  usage: { inputTokens?: number | undefined; outputTokens?: number | undefined },
): AgentEvent {
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  return { type: "cost", usd: llmCostUsd(input, output, opts.pricing?.(ref)), tokens: input + output };
}

function warnUnpriced(opts: LlmRuntimeOptions, warned: Set<string>, ref: string): void {
  const provider = providerOf(ref);
  if (opts.pricing === undefined || opts.pricing(ref) !== undefined || warned.has(provider)) return;
  warned.add(provider);
  opts.warn?.(`llm provider ${provider} has no pricing, so cost limits cannot apply to its runs; set llm.providers.${provider}.pricing`);
}

async function* fromSdk(opts: LlmRuntimeOptions, req: AgentStartRequest, abortSignal: AbortSignal): AsyncIterable<AgentEvent> {
  const model = await modelOf(opts, req.model);
  const { generateObject, jsonSchema, streamText: stream } = await import("ai");
  if (req.outputSchema !== undefined) {
    const result = await generateObject({ model, schema: jsonSchema(req.outputSchema), prompt: req.prompt, abortSignal });
    yield { type: "text", text: JSON.stringify(result.object) };
    yield costEvent(opts, req.model, result.usage);
    return;
  }
  const result = stream({ model, prompt: req.prompt, abortSignal });
  for await (const delta of result.textStream) yield { type: "text", text: delta };
  if (abortSignal.aborted) return;
  yield costEvent(opts, req.model, await result.usage);
}

export function createLlmRuntime(opts: LlmRuntimeOptions = {}): AgentRuntime {
  const runs = new Map<string, AbortController>();
  const warned = new Set<string>();
  return {
    id: "llm",
    capabilities: LLM_RUNTIME_CAPS,
    async *start(req: AgentStartRequest): AsyncIterable<AgentEvent> {
      const controller = new AbortController();
      runs.set(req.runId, controller);
      warnUnpriced(opts, warned, req.model);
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
