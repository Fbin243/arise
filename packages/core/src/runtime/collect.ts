import type { AgentRunArgs, AgentRunResult, AgentRuntime, AgentStartRequest } from "@arise/sdk/ports";
import type { AgentEvent } from "@arise/sdk/ports";
import { AgentResultError, finalOutput, outputValidator } from "./result.js";

export function startRequestOf(args: AgentRunArgs, runId: string): AgentStartRequest {
  return {
    runId,
    questId: args.questId,
    directory: args.directory,
    agent: args.agent,
    model: args.model,
    prompt: args.prompt,
    binding: args.binding,
    ...(args.files === undefined ? {} : { files: args.files }),
    ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
    ...(args.step === undefined ? {} : { step: args.step }),
    ...(args.outputSchema === undefined ? {} : { outputSchema: args.outputSchema }),
    ...(args.runtimeOptions === undefined ? {} : { runtimeOptions: args.runtimeOptions }),
    ...(args.onSession === undefined ? {} : { onSession: args.onSession }),
  };
}

function checkResult(event: Extract<AgentEvent, { type: "result" }>, req: AgentStartRequest, duplicate: boolean): void {
  if (duplicate || event.runId !== req.runId || event.sessionId === "") throw new Error("invalid terminal agent result");
  if (req.sessionId !== undefined && event.sessionId !== req.sessionId) throw new Error("runtime returned a different session");
}

export async function collectAgentRun(runtime: AgentRuntime, req: AgentStartRequest): Promise<AgentRunResult> {
  outputValidator(req.outputSchema);
  let result: Extract<AgentEvent, { type: "result" }> | undefined;
  let costUsd = 0;
  let tokens = 0;
  let needsInput = false;
  let done = false;
  let error: string | undefined;
  for await (const event of runtime.start(req)) {
    if (done) throw new Error("runtime emitted an event after completion");
    switch (event.type) {
      case "text":
        break;
      case "result":
        checkResult(event, req, result !== undefined);
        result = event;
        break;
      case "tool_call":
      case "tool_result":
        break;
      case "cost":
        costUsd += event.usd;
        tokens += event.tokens;
        break;
      case "needs_input":
        needsInput = true;
        break;
      case "error":
        error = event.message;
        break;
      case "done":
        if (event.runId !== req.runId) throw new Error("runtime completed a different run");
        done = true;
        break;
    }
  }
  if (error !== undefined) throw new Error(error);
  if (!done || result === undefined) throw new Error("runtime ended without a completed terminal result");
  needsInput ||= result.status === "needs_input";
  const completed: AgentRunResult = {
    sessionId: result.sessionId,
    text: result.text,
    costUsd,
    tokens,
    needsInput,
    model: req.model,
  };
  try {
    return { ...completed, ...finalOutput(result.text, req.outputSchema, needsInput) };
  } catch (cause) {
    throw new AgentResultError(cause instanceof Error ? cause.message : String(cause), completed);
  }
}
