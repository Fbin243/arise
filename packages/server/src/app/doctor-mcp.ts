import { randomBytes, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { QuestService } from "./quest-service.js";
import { type DoctorScope, applyDoctor, requireDoctorScope } from "./doctor-scope.js";
import { registerDoctorTranscript } from "./doctor-transcript.js";

export function scopedDoctorTools(engine: QuestService, scope: DoctorScope) {
  const id = z.strictObject({ id: z.literal(scope.parent) });
  return {
    arise_quest_get: {
      schema: id,
      run: () => {
        const q = requireDoctorScope(engine, scope);
        const sessions = [
          ...new Set([
            q.session_id,
            ...engine.store.stepState.sessions(q.id).map((s) => s.sessionId),
            ...engine.store.costs.sessionIds(q.id),
          ]),
        ]
          .filter((s): s is string => s !== null)
          .slice(-128);
        return { ...engine.queries.view(q), prompt: q.prompt.slice(0, 32000), sessions, steps: engine.store.steps.list(q.id) };
      },
    },
    arise_quest_timeline: {
      schema: id,
      run: () => {
        requireDoctorScope(engine, scope);
        return {
          events: engine.store.questEvents.recent(scope.parent, 128),
          transitions: engine.store.transitions.recent(scope.parent, 128),
        };
      },
    },
    arise_quest_definitions: {
      schema: id,
      run: () => {
        requireDoctorScope(engine, scope);
        const rt = engine.config.runtimeOf(scope.parent);
        const pipeline = rt.pipeline.definition(scope.parent);
        const agents = new Set(pipeline.steps.flatMap((s) => Object.values(s.with).filter((v): v is string => typeof v === "string")));
        return {
          pipeline,
          agents: [...rt.pipeline.registries.agents.values()].filter((a) => agents.has(a.id)).map((a) => ({ id: a.id, value: a.value })),
          outputs: engine.store.outputs.all(scope.parent),
        };
      },
    },
    arise_doctor_apply: {
      schema: z.strictObject({}),
      run: () => applyDoctor(engine, scope),
    },
  };
}

function authorized(request: Request, token: string): boolean {
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function serveDoctorScope(engine: QuestService, scope: DoctorScope) {
  requireDoctorScope(engine, scope);
  const token = randomBytes(32).toString("hex");
  const expires = Date.now() + 10 * 60_000;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (Date.now() >= expires || !authorized(request, token)) return new Response("Unauthorized", { status: 401 });
      if (new URL(request.url).pathname !== "/mcp" || request.headers.has("origin")) return new Response("Forbidden", { status: 403 });
      const mcp = new McpServer({ name: "arise-quest-doctor", version: "1.0.0" });
      registerDoctorTranscript(mcp, engine, scope);
      for (const [name, tool] of Object.entries(scopedDoctorTools(engine, scope))) {
        if (name === "arise_doctor_apply" && scope.step !== "fix") continue;
        mcp.registerTool(name, { inputSchema: tool.schema }, () => {
          try {
            return { content: [{ type: "text" as const, text: JSON.stringify(tool.run()) }] };
          } catch (error) {
            return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
          }
        });
      }
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, maxRequestBodySize: 16384 });
      await mcp.connect(transport);
      try {
        return await transport.handleRequest(request);
      } finally {
        await mcp.close();
      }
    },
  });
  return {
    binding: {
      id: `doctor-${scope.child}-${scope.step}`,
      description: "Parent-scoped arise recovery tools",
      url: `http://127.0.0.1:${server.port}/mcp`,
      args: [],
      env: {},
      headers: { Authorization: `Bearer ${token}` },
    },
    close: () => server.stop(true),
  };
}
