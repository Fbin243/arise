import type { AgentRunArgs, AgentRunResult, AgentRuntime, AgentStartRequest } from "@arise/sdk/ports";

export function startRequestOf(args: AgentRunArgs, runId: string): AgentStartRequest {
  return {
    runId,
    questId: args.questId,
    directory: args.directory,
    agent: args.agent,
    model: args.model,
    prompt: args.prompt,
    binding: args.binding,
    ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
    ...(args.step === undefined ? {} : { step: args.step }),
    ...(args.outputSchema === undefined ? {} : { outputSchema: args.outputSchema }),
    ...(args.runtimeOptions === undefined ? {} : { runtimeOptions: args.runtimeOptions }),
    ...(args.onSession === undefined ? {} : { onSession: args.onSession }),
  };
}

export async function collectAgentRun(runtime: AgentRuntime, req: AgentStartRequest): Promise<AgentRunResult> {
  let text = "";
  let costUsd = 0;
  let tokens = 0;
  let needsInput = false;
  let runId = req.runId;
  let error: string | undefined;
  for await (const event of runtime.start(req)) {
    switch (event.type) {
      case "text":
        text += event.text;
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
        if (event.question !== "") text = text === "" ? event.question : text;
        break;
      case "error":
        error = event.message;
        break;
      case "done":
        runId = event.runId === "" ? runId : event.runId;
        break;
    }
  }
  if (error !== undefined) throw new Error(error);
  return {
    sessionId: req.sessionId ?? runId,
    text,
    costUsd,
    tokens,
    needsInput,
    model: req.model,
  };
}
