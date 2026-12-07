import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { QuestService } from "./quest-service.js";
import { type DoctorScope, requireDoctorScope } from "./doctor-scope.js";

export function registerDoctorTranscript(mcp: McpServer, engine: QuestService, scope: DoctorScope) {
  mcp.registerTool(
    "arise_quest_transcript_page",
    {
      inputSchema: z.strictObject({ id: z.literal(scope.parent), session: z.string(), cursor: z.string().max(2000).optional() }),
    },
    async (args) => {
      const q = requireDoctorScope(engine, scope);
      const sessions = [
        q.session_id,
        ...engine.store.stepState.sessions(q.id).map((s) => s.sessionId),
        ...engine.store.costs.sessionIds(q.id),
      ];
      if (!sessions.includes(args.session)) {
        return { isError: true, content: [{ type: "text" as const, text: "Session is not owned by the parent quest" }] };
      }
      const result = await engine.doctorTranscript?.transcriptPage({
        questId: scope.parent,
        sessionId: args.session,
        cursor: args.cursor,
        limit: 20,
        maxBytes: 32000,
        signal: AbortSignal.timeout(5000),
      });
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result ?? { error: "bounded transcript capability unavailable" }) }],
      };
    },
  );
}
