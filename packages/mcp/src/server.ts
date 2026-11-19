import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AriseClient } from "@arise/cli";
import { RegistryClient, registerRegistryTools } from "./registry-tools.js";
import { registerWatchTools } from "./watch-tools.js";
import {
  actOnQuest,
  listModels,
  listQuests,
  listRepos,
  listWorktrees,
  questLogs,
  resume,
  sayToQuest,
  setModel,
  showQuest,
  startQuest,
  stopAll,
  type QuestAction,
  type SayKind,
} from "./tools.js";

const idShape = { id: z.string().min(4).describe("quest id or unique prefix, at least 4 characters") };
const textShape = { ...idShape, text: z.string().min(1) };

type Run = () => Promise<string>;

async function respond(run: Run): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  try {
    return { content: [{ type: "text", text: await run() }] };
  } catch (e) {
    return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}

function registerReads(server: McpServer, client: AriseClient): void {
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
  server.registerTool("arise_models", { description: "Model assigned to each arise agent" }, () => respond(() => listModels(client)));
  server.registerTool("arise_worktrees", { description: "Worktrees available for a quest", inputSchema: idShape }, ({ id }) =>
    respond(() => listWorktrees(client, id)),
  );
}

function registerQuestWrites(server: McpServer, client: AriseClient): void {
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

function registerControls(server: McpServer, client: AriseClient): void {
  server.registerTool("arise_stop_all", { description: "Emergency stop: halt every quest" }, () => respond(() => stopAll(client)));
  server.registerTool("arise_resume", { description: "Clear the emergency stop" }, () => respond(() => resume(client)));
  server.registerTool(
    "arise_set_model",
    {
      description: "Change the model of an agent or 'all' (provider/model). Ask the user to confirm before calling.",
      inputSchema: { agent: z.string().min(1), model: z.string().min(1) },
    },
    ({ agent, model }) => respond(() => setModel(client, agent, model)),
  );
}

export function createServer(client: AriseClient, registry: RegistryClient = new RegistryClient()): McpServer {
  const server = new McpServer({ name: "arise", version: "0.0.0" });
  registerReads(server, client);
  registerQuestWrites(server, client);
  registerControls(server, client);
  registerWatchTools(server, client, respond);
  registerRegistryTools(server, registry, respond);
  return server;
}
