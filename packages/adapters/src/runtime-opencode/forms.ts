import type { Host } from "../opencode-client.js";
import type { RuntimeFormsPort } from "@arise/sdk/ports";
import { z } from "zod";

const option = z.object({ value: z.string(), label: z.string(), description: z.string().optional() });
const field = z.object({
  key: z.string(),
  title: z.string(),
  description: z.string().optional(),
  type: z.string(),
  custom: z.boolean().optional(),
  options: z.array(option).optional(),
});
const listing = z.object({
  data: z.array(z.object({ id: z.string(), sessionID: z.string(), title: z.string(), fields: z.array(field) })),
});

export class RuntimeFormError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface FormHost {
  endpoint?: Host["endpoint"];
  sessions: { get(input: { sessionID: string }): Promise<{ metadata?: Record<string, unknown> | undefined }> };
}

export function createRuntimeForms(host: FormHost): RuntimeFormsPort {
  async function request(path: string, body?: Record<string, unknown>): Promise<unknown> {
    const endpoint = host.endpoint;
    if (endpoint === undefined) throw new RuntimeFormError("runtime forms unavailable", 503);
    const response = await endpoint.request(`${endpoint.url}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...endpoint.headers, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new RuntimeFormError("runtime form request failed", response.status);
    return response.status === 204 ? undefined : response.json();
  }

  async function owned(questId: string, sessionId: string): Promise<string> {
    const session = await host.sessions.get({ sessionID: sessionId });
    if (session.metadata?.["questId"] !== questId) throw new RuntimeFormError("session does not belong to quest", 404);
    return `/api/session/${encodeURIComponent(sessionId)}/form`;
  }

  return {
    async list(questId, sessionId) {
      return listing.parse(await request(await owned(questId, sessionId))).data;
    },
    async reply(input: { questId: string; sessionId: string; formId: string; answer: Record<string, unknown> }): Promise<void> {
      const path = await owned(input.questId, input.sessionId);
      await request(`${path}/${encodeURIComponent(input.formId)}/reply`, { answer: input.answer });
    },
  };
}
