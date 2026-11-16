import { OpenCode } from "@opencode/sdk";
import type { AgentRunArgs, AgentRunResult, RuntimePort } from "@arise/core";
import { execa } from "execa";

export interface OpenCodeRuntimeOptions {
  systemFor: (agent: string) => string;
  readOnly: (agent: string) => boolean;
  databasePath?: string;
}

export interface OpenCodeRuntime extends RuntimePort {
  close(): Promise<void>;
  host: Awaited<ReturnType<typeof OpenCode.create>>;
}

interface ContextMessage {
  type: string;
  content?: { type: string; text?: string }[];
}

function splitModel(model: string): { providerID: string; id: string } {
  const i = model.indexOf("/");
  if (i < 0) throw new Error(`model must be provider/model: ${model}`);
  return { providerID: model.slice(0, i), id: model.slice(i + 1) };
}

async function porcelain(dir: string): Promise<string> {
  const r = await execa("git", ["status", "--porcelain"], { cwd: dir, reject: false });
  return r.stdout;
}

export async function createOpenCodeRuntime(opts: OpenCodeRuntimeOptions): Promise<OpenCodeRuntime> {
  const host = await OpenCode.create(opts.databasePath ? { database: { path: opts.databasePath } } : {});
  const lastCost = new Map<string, number>();
  const lastTokens = new Map<string, number>();

  async function runAgent(a: AgentRunArgs): Promise<AgentRunResult> {
    const model = splitModel(a.model);
    const sessionID: string = a.sessionId
      ? a.sessionId
      : (
          await host.sessions.create({
            title: `${a.agent}:${a.questId.slice(0, 8)}`,
            model,
            location: { directory: a.directory },
            metadata: { questId: a.questId, agent: a.agent },
          })
        ).id;
    if (a.sessionId) await host.sessions.switchModel({ sessionID, model });
    const guarded = opts.readOnly(a.agent);
    const before = guarded ? await porcelain(a.directory) : "";
    await host.sessions.prompt({ sessionID, text: `${opts.systemFor(a.agent)}\n\n${a.prompt}` });
    await host.sessions.wait({ sessionID });
    if (guarded) {
      const after = await porcelain(a.directory);
      if (after !== before) {
        if (before === "") {
          await execa("git", ["reset", "--hard"], { cwd: a.directory });
          await execa("git", ["clean", "-fd"], { cwd: a.directory });
        }
        throw new Error(`read-only agent ${a.agent} modified the worktree`);
      }
    }
    const info = await host.sessions.get({ sessionID });
    const totalTokens = info.tokens.input + info.tokens.output + info.tokens.reasoning;
    const costDelta = info.cost - (lastCost.get(sessionID) ?? 0);
    const tokenDelta = totalTokens - (lastTokens.get(sessionID) ?? 0);
    lastCost.set(sessionID, info.cost);
    lastTokens.set(sessionID, totalTokens);
    const messages = (await host.sessions.context({ sessionID })) as unknown as ContextMessage[];
    const assistants = messages.filter((m) => m.type === "assistant");
    const last = assistants[assistants.length - 1];
    const text = (last?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
    if (info.outcome === "failed") throw new Error(`agent ${a.agent} failed`);
    return { sessionId: sessionID, text, costUsd: Math.max(costDelta, 0), tokens: Math.max(tokenDelta, 0), needsInput: /^NEEDS_INPUT:/m.test(text) };
  }

  return {
    host,
    runAgent,
    async abort(sessionId) {
      await host.sessions.interrupt({ sessionID: sessionId });
    },
    async close() {
      await host.close();
    },
  };
}
