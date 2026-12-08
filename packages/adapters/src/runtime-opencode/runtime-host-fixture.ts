import type { Host } from "../opencode-client.js";

type CreateInput = Parameters<Host["sessions"]["create"]>[0];
type UpdateInput = Parameters<Host["sessions"]["update"]>[0];

export function recordSessionHost(base: Host, calls: string[], extra: Partial<Host> = {}) {
  const creates: CreateInput[] = [];
  const updates: UpdateInput[] = [];
  const prompts: string[] = [];
  const promptAgents: unknown[] = [];
  let metadata: NonNullable<CreateInput>["metadata"];
  const host: Host = {
    ...base,
    sessions: {
      ...base.sessions,
      create: (input) => {
        creates.push(input);
        metadata = input?.metadata;
        calls.push(`create:${input?.agent}:${input?.permissions?.[0]?.action}`);
        return base.sessions.create(input);
      },
      switchAgent: (input) => {
        calls.push(`switchAgent:${input.agent}`);
        return Promise.resolve();
      },
      update: async (input) => {
        updates.push(input);
        await Bun.sleep(0);
        if (input.metadata !== undefined) metadata = input.metadata;
        calls.push("update");
        await base.sessions.update(input);
      },
      switchModel: () => {
        calls.push("switchModel");
        return Promise.resolve();
      },
      prompt: (input) => {
        prompts.push(input.text);
        promptAgents.push(metadata?.["agent"]);
        return base.sessions.prompt(input);
      },
    },
    ...extra,
  };
  return { host, creates, updates, prompts, promptAgents };
}
