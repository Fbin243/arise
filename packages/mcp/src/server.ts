import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError } from "@arise/client";
import type { AriseApi } from "@arise/cli";
import { registerRegistryTools } from "./registry-tools.js";
import { registerWatchTools } from "./watch-tools.js";
import {
  actOnQuest,
  decideQuest,
  listModels,
  listQuests,
  listRepos,
  listWorktrees,
  messageQuest,
  questLogs,
  resume,
  restartQuest,
  sayToQuest,
  showQuest,
  startQuest,
  stopAll,
  type QuestAction,
  type SayKind,
} from "./tools.js";

const idShape = { id: z.string().min(4).describe("quest id or unique prefix, at least 4 characters") };
const textShape = { ...idShape, text: z.string().min(1) };

type Run = () => Promise<string>;

function failureText(e: unknown): string {
  if (e instanceof ApiError && e.problems.length > 0) return `${e.message}\n${e.problems.map((p) => `- ${p}`).join("\n")}`;
  return e instanceof Error ? e.message : String(e);
}

async function respond(run: Run): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  try {
    return { content: [{ type: "text", text: await run() }] };
  } catch (e) {
    return { content: [{ type: "text", text: failureText(e) }], isError: true };
  }
}

function registerReads(server: McpServer, client: AriseApi): void {
  server.registerTool("arise_status", { description: "List all quests with lane, status, cost and PR" }, () =>
    respond(() => listQuests(client)),
  );
  server.registerTool("arise_repos", { description: "List repositories registered with arise" }, () => respond(() => listRepos(client)));
  server.registerTool(
    "arise_show",
    { description: "Show one quest: pending questions, plan awaiting approval, recent timeline events", inputSchema: idShape },
    ({ id }) => respond(() => showQuest(client, id)),
  );
  server.registerTool(
    "arise_logs",
    { description: "Live agent activity (tool calls and text) of a quest", inputSchema: idShape },
    ({ id }) => respond(() => questLogs(client, id)),
  );
  server.registerTool("arise_models", { description: "Models available to arise agents (provider/model)" }, () =>
    respond(() => listModels(client)),
  );
  server.registerTool("arise_worktrees", { description: "Worktrees available for a quest", inputSchema: idShape }, ({ id }) =>
    respond(() => listWorktrees(client, id)),
  );
}

function registerQuestWrites(server: McpServer, client: AriseApi): void {
  server.registerTool(
    "arise_decide",
    {
      description: "Submit a choice to a waiting quest. Ask the user to confirm approval choices before calling.",
      inputSchema: { ...idShape, choice: z.string().min(1), note: z.string().optional() },
    },
    ({ id, choice, note }) => respond(() => decideQuest(client, id, choice, note)),
  );
  server.registerTool("arise_message", { description: "Send guidance to a quest", inputSchema: textShape }, ({ id, text }) =>
    respond(() => messageQuest(client, id, text)),
  );
  server.registerTool(
    "arise_restart",
    {
      description: "Restart a quest from its failed step or the beginning",
      inputSchema: { ...idShape, fromStart: z.boolean().optional() },
    },
    ({ id, fromStart }) => respond(() => restartQuest(client, id, fromStart)),
  );
  server.registerTool(
    "arise_start_quest",
    {
      description:
        "Hand a request to the orchestrator, which clarifies it, picks the pipeline and repository and starts the work. Repo is an optional registered repo name or path; without it the orchestrator decides. planMode grill asks planning questions first; direct skips them.",
      inputSchema: { prompt: z.string().min(1), repo: z.string().min(1).optional(), planMode: z.enum(["grill", "direct"]).optional() },
    },
    ({ prompt, repo, planMode }) => respond(() => startQuest(client, prompt, repo, planMode)),
  );
  const says: [string, SayKind, string][] = [
    [
      "arise_answer",
      "answer",
      "Answer planning questions. Use 'yes all' to accept every recommendation, or shorthand like '1B; 2A; 3: custom text'.",
    ],
    ["arise_feedback", "feedback", "Ask the planner to revise the plan awaiting approval"],
    ["arise_steer", "steer", "Send guidance to a running or blocked quest"],
  ];
  for (const [name, kind, description] of says) {
    server.registerTool(name, { description, inputSchema: textShape }, ({ id, text }) => respond(() => sayToQuest(client, kind, id, text)));
  }
  const acts: [string, QuestAction, string][] = [
    ["arise_approve", "approve", "Approve the plan or the merge of a quest. Ask the user to confirm before calling."],
    ["arise_reject", "reject", "Reject and stop a quest"],
    ["arise_stop", "stop", "Stop one quest"],
    ["arise_retry", "retry", "Re-arise a quest that is blocked or failed"],
  ];
  for (const [name, action, description] of acts) {
    server.registerTool(name, { description, inputSchema: idShape }, ({ id }) => respond(() => actOnQuest(client, action, id)));
  }
}

function registerControls(server: McpServer, client: AriseApi): void {
  server.registerTool("arise_stop_all", { description: "Emergency stop: halt every quest" }, () => respond(() => stopAll(client)));
  server.registerTool("arise_resume", { description: "Clear the emergency stop" }, () => respond(() => resume(client)));
}

export function createServer(client: AriseApi): McpServer {
  const server = new McpServer({ name: "arise", version: "0.0.0" });
  registerReads(server, client);
  registerQuestWrites(server, client);
  registerControls(server, client);
  registerWatchTools(server, client, respond);
  registerRegistryTools(server, client.hc, respond);
  return server;
}
