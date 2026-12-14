import { type ChatRow, collectAgentRun, resolveBinding, resolveRuntimeOptions } from "@arise/core";
import type { AgentFile, AgentRuntime } from "@arise/sdk/ports";
import type { QuestService } from "./quest-service.js";
import { observeChatRuntime } from "./chat-activity.js";

export interface ChatTurnResult {
  text: string;
  costUsd: number;
  tokens: number;
  needsInput: boolean;
}

export interface ChatTurn {
  runtime: AgentRuntime;
  done: Promise<ChatTurnResult>;
}

export function questContext(engine: QuestService, questId: string): string {
  const quest = engine.store.quests.get(questId);
  const title = quest === undefined ? "" : ` "${quest.title}"`;
  return [
    `This conversation is about quest ${questId}${title}.`,
    `Inspect it with \`arise show ${questId}\` and act on it through the arise CLI or MCP tools.`,
  ].join(" ");
}

function promptOf(engine: QuestService, chat: ChatRow, text: string): string {
  if (chat.sessionId !== null || chat.questId === null) return text;
  return `${questContext(engine, chat.questId)}\n\n${text}`;
}

export interface ChatTurnMessage {
  text: string;
  files: AgentFile[];
}

export function startChatTurn(engine: QuestService, chat: ChatRow, message: ChatTurnMessage, onStep: (step: string) => void): ChatTurn {
  const registries = engine.config.baseRegistries;
  const bot = [...registries.agents.values()].find((b) => b.enabled && (b.id === chat.agent || b.value.aliases.includes(chat.agent)));
  if (bot === undefined) throw new Error(`unknown agent ${chat.agent}`);
  const model = bot.value.model;
  if (model === undefined) throw new Error(`agent ${bot.id} needs a model: set model in config.yaml`);
  const runtime = engine.agentRuntimes().must(bot.value.runtime);
  const runtimeOptions = resolveRuntimeOptions(bot.value);
  const resume = chat.sessionId !== null && chat.runtime === runtime.id ? chat.sessionId : undefined;
  const done = collectAgentRun(observeChatRuntime(runtime, onStep), {
    runId: crypto.randomUUID(),
    questId: chat.id,
    directory: engine.home ?? process.cwd(),
    agent: bot.id,
    model,
    prompt: promptOf(engine, chat, message.text),
    ...(message.files.length === 0 ? {} : { files: message.files }),
    ...(runtimeOptions === undefined ? {} : { runtimeOptions }),
    binding: resolveBinding(registries, bot.value, { skills: [], tools: [], mcps: [] }),
    onSession: (sessionId) => engine.store.chats.bindSession(chat.id, sessionId, runtime.id),
    ...(resume === undefined ? {} : { sessionId: resume }),
  }).then((res) => {
    engine.store.chats.bindSession(chat.id, res.sessionId, runtime.id);
    return { text: res.text, costUsd: res.costUsd, tokens: res.tokens, needsInput: res.needsInput === true };
  });
  return { runtime, done };
}
