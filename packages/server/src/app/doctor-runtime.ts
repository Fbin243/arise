import type { AgentRuntime, AgentStartRequest } from "@arise/sdk/ports";
import type { QuestService } from "./quest-service.js";
import { serveDoctorScope } from "./doctor-mcp.js";
import { HttpError } from "./registry-store.js";

const origins = new WeakMap<AgentRuntime, AgentRuntime>();

async function* scopedStart(engine: QuestService, upstream: AgentRuntime, request: AgentStartRequest) {
  const parents = engine.store.links.parents(request.questId, "doctor");
  const parent = parents[0];
  if (parent === undefined) {
    yield* upstream.start(request);
    return;
  }
  if (parents.length !== 1 || request.agent !== "quest-doctor" || upstream.id !== "opencode") {
    throw new HttpError(403, "doctor requires one parent and the scoped runtime");
  }
  const scoped = await serveDoctorScope(engine, { parent, child: request.questId, step: request.step ?? "" });
  const { sessionId: _sessionId, ...fresh } = request;
  try {
    yield* upstream.start({
      ...fresh,
      binding: {
        system: request.binding.system,
        permissions: { workspace: "read", shell: [] },
        skills: [],
        tools: [],
        mcps: [scoped.binding],
      },
      runtimeOptions: { tools: { "*": false, read: false, edit: false, shell: false, skill: false } },
    });
  } finally {
    await scoped.close();
  }
}

export function doctorRuntime(engine: QuestService, upstream: AgentRuntime): AgentRuntime {
  const original = origins.get(upstream) ?? upstream;
  const wrapped = new Proxy(original, {
    get(target, key) {
      if (key === "start") return (request: AgentStartRequest) => scopedStart(engine, original, request);
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  origins.set(wrapped, original);
  return wrapped;
}
