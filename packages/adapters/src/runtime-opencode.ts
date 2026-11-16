import { OpenCode as RemoteClient } from "@opencode/client";
import { Service } from "@opencode/client/service";
import type { ActivityLine, AgentRunArgs, AgentRunResult, RuntimePort } from "@arise/core";
import { execa } from "execa";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface OpenCodeRuntimeOptions {
  systemFor: (agent: string) => string;
  readOnly: (agent: string) => boolean;
  onActivity?: (line: ActivityLine) => void;
}

export type Completer = (model: string, prompt: string) => Promise<string>;

export interface OpenCodeRuntime extends RuntimePort {
  complete: Completer;
  close(): Promise<void>;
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

type Client = ReturnType<typeof RemoteClient.make>;
type Host = Client & { sessions: Client["session"]; close: () => Promise<void> };

async function connectService(): Promise<Host> {
  const endpoint = await Service.ensure();
  const client = RemoteClient.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
  const host = {
    ...client,
    sessions: client.session,
    close: () => Promise.resolve(),
  };
  return host;
}

function inputSummary(input: Record<string, unknown>): string {
  const value = Object.values(input).find((v): v is string => typeof v === "string");
  return (value ?? "").replace(/\s+/g, " ").slice(0, 120);
}

interface Owner {
  questId: string;
  agent: string;
}

function watchActivity(host: Host, owners: Map<string, Owner>, emit: (line: ActivityLine) => void): void {
  const toolNames = new Map<string, string>();
  const push = (sessionID: string, kind: ActivityLine["kind"], text: string, ts: number): void => {
    const owner = owners.get(sessionID);
    if (owner !== undefined && text.trim() !== "") emit({ ...owner, kind, text, ts });
  };
  void (async () => {
    const stream = host.event.subscribe({ types: ["session.tool.input.started", "session.tool.called", "session.text.ended"] });
    for await (const event of stream) {
      if (event.type === "session.tool.input.started") toolNames.set(event.data.id, event.data.name);
      else if (event.type === "session.tool.called")
        push(event.data.sessionID, "tool", `${toolNames.get(event.data.id) ?? "tool"} ${inputSummary(event.data.input)}`, event.created);
      else if (event.type === "session.text.ended") push(event.data.sessionID, "text", event.data.text.slice(0, 300), event.created);
    }
  })().catch(() => undefined);
}

export async function createOpenCodeRuntime(opts: OpenCodeRuntimeOptions): Promise<OpenCodeRuntime> {
  const host = await connectService();
  const lastCost = new Map<string, number>();
  const lastTokens = new Map<string, number>();
  const owners = new Map<string, Owner>();
  if (opts.onActivity) watchActivity(host, owners, opts.onActivity);

  async function runAgent(a: AgentRunArgs): Promise<AgentRunResult> {
    const model = splitModel(a.model);
    const sessionID: string =
      a.sessionId ??
      (
        await host.sessions.create({
          title: `${a.agent}:${a.questId.slice(0, 8)}`,
          model,
          location: { directory: a.directory },
          metadata: { questId: a.questId, agent: a.agent },
        })
      ).id;
    owners.set(sessionID, { questId: a.questId, agent: a.agent });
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
    if (info.outcome === "failed") {
      const failure = [...(messages as unknown as { error?: { message?: string } }[])].reverse().find((m) => m.error)?.error?.message;
      throw new Error(`agent ${a.agent} failed${failure ? `: ${failure}` : ""}`);
    }
    return {
      sessionId: sessionID,
      text,
      costUsd: Math.max(costDelta, 0),
      tokens: Math.max(tokenDelta, 0),
      needsInput: /^NEEDS_INPUT:/m.test(text),
    };
  }

  async function complete(modelRef: string, prompt: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "arise-complete-"));
    const sessionID: string = (
      await host.sessions.create({ title: "arise:complete", model: splitModel(modelRef), location: { directory: dir } })
    ).id;
    await host.sessions.prompt({ sessionID, text: prompt });
    await host.sessions.wait({ sessionID });
    const messages = (await host.sessions.context({ sessionID })) as unknown as ContextMessage[];
    const last = messages.filter((m) => m.type === "assistant").pop();
    await rm(dir, { recursive: true, force: true });
    return (last?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n");
  }

  return {
    complete,
    runAgent,
    async abort(sessionId) {
      await host.sessions.interrupt({ sessionID: sessionId });
    },
    async close() {
      await host.close();
    },
  };
}
