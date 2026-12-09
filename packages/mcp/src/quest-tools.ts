import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, object, queryRepo, register, repoShape, stringMap, type ToolContext } from "./tools.js";
import { registerQuestWrites } from "./quest-writes.js";
import { resolveQuestId } from "./quest-id.js";
import { registerWorkdirTools } from "./workdir-tools.js";
import { registerChatTools } from "./chat-tools.js";
import { registerAgentChatTools } from "./agent-chat-tools.js";

const requestShape = {
  text: id,
  source: id.default("mcp"),
  pipeline: id.optional(),
  ...repoShape,
  channel: id.optional(),
  actor: id.optional(),
  labels: stringMap.optional(),
  headers: stringMap.optional(),
  query: stringMap.optional(),
  facts: object.optional(),
  body: z.json().optional(),
  mode: z.enum(["interactive", "autonomous"]).optional(),
  key: id.optional(),
};

export function registerQuestTools(ctx: ToolContext): void {
  const c = ctx.api.api;
  for (const name of ["arise_quest_list", "arise_status"]) {
    register(ctx, { name, operation: "quest_list", shape: {}, run: () => unwrap(c.quests.$get()) });
  }
  for (const name of ["arise_repo_list", "arise_repos"]) {
    register(ctx, { name, operation: "repo_list", shape: {}, run: () => unwrap(c.repos.$get()) });
  }
  register(ctx, { name: "arise_repo_add", operation: "repo_add", shape: { path: id }, run: (a) => unwrap(c.repos.$post({ json: a })) });
  register(ctx, { name: "arise_quest_get", operation: "quest_get", shape: { id }, run: (a) => unwrap(c.quests[":id"].$get({ param: a })) });
  register(ctx, {
    name: "arise_show",
    operation: "quest_get",
    shape: { id },
    run: async (a) => unwrap(c.quests[":id"].$get({ param: { id: await resolveQuestId(ctx, a.id) } })),
  });
  register(ctx, {
    name: "arise_quest_activity",
    operation: "quest_activity",
    shape: { id, limit: z.number().int().min(1).max(200).optional() },
    run: (a) =>
      unwrap(c.quests[":id"].activity.$get({ param: { id: a.id }, query: a.limit === undefined ? {} : { limit: String(a.limit) } })),
  });
  register(ctx, {
    name: "arise_logs",
    operation: "quest_activity",
    shape: { id },
    run: async (a) => unwrap(c.quests[":id"].activity.$get({ param: { id: await resolveQuestId(ctx, a.id) }, query: { limit: "100" } })),
  });
  registerQuestViews(ctx);
  for (const name of ["arise_request_submit", "arise_route_test"]) {
    register(ctx, {
      name,
      operation: name === "arise_request_submit" ? "request_submit" : "route_test",
      shape: requestShape,
      run: (a) => (name === "arise_request_submit" ? unwrap(c.requests.$post({ json: a })) : unwrap(c.routes.test.$post({ json: a }))),
    });
  }
  register(ctx, {
    name: "arise_route_list",
    operation: "route_list",
    shape: repoShape,
    run: (a) => unwrap(c.routes.$get({ query: queryRepo(a) })),
  });
  register(ctx, {
    name: "arise_start_quest",
    operation: "request_submit",
    shape: { prompt: id, ...repoShape, planMode: z.enum(["grill", "direct"]).optional() },
    run: (a) =>
      unwrap(
        c.requests.$post({
          json: {
            text: a.prompt,
            source: "mcp",
            ...queryRepo(a),
            ...(a.planMode === undefined ? {} : { facts: { "plan.mode": a.planMode } }),
          },
        }),
      ),
  });
  register(ctx, {
    name: "arise_agent_ask",
    operation: "agent_ask",
    shape: { quest: id, agent: id, message: z.string().trim().min(1).max(16000), key: z.string().trim().min(1).max(120) },
    run: (a) => unwrap(c.agents.ask.$post({ json: a })),
  });
  register(ctx, {
    name: "arise_agent_ask_get",
    operation: "agent_ask_get",
    shape: { id },
    run: (a) => unwrap(c.agents.ask[":id"].$get({ param: a })),
  });
  registerQuestWrites(ctx);
  registerWorkdirTools(ctx);
  registerChatTools(ctx);
  registerAgentChatTools(ctx);
}

function registerQuestViews(ctx: ToolContext): void {
  const c = ctx.api.api.quests[":id"];
  register(ctx, { name: "arise_quest_steps", operation: "quest_steps", shape: { id }, run: (a) => unwrap(c.steps.$get({ param: a })) });
  register(ctx, {
    name: "arise_step_output",
    operation: "step_output",
    shape: { id, step: id },
    run: (a) => unwrap(c.steps[":step"].output.$get({ param: a })),
  });
  register(ctx, {
    name: "arise_quest_timeline",
    operation: "quest_timeline",
    shape: { id },
    run: (a) => unwrap(c.timeline.$get({ param: a })),
  });
  register(ctx, {
    name: "arise_quest_transcript",
    operation: "quest_transcript",
    shape: { id },
    run: (a) => unwrap(c.transcript.$get({ param: a })),
  });
  for (const name of ["arise_worktree_list", "arise_worktrees"]) {
    register(ctx, {
      name,
      operation: "worktree_list",
      shape: { id },
      run: (a) => unwrap(c.worktrees.$get({ param: a })),
      ...(name === "arise_worktrees" ? { normalize: async (a: { id: string }) => ({ id: await resolveQuestId(ctx, a.id) }) } : {}),
    });
  }
  register(ctx, {
    name: "arise_worktree_use",
    operation: "worktree_use",
    shape: { id, target: id, confirm: z.boolean().optional() },
    run: ({ id: quest, ...json }) => unwrap(c.worktree.$post({ param: { id: quest }, json })),
  });
  register(ctx, {
    name: "arise_runtime_forms_list",
    operation: "runtime_forms_list",
    shape: { id, session: id },
    run: (a) => unwrap(c.sessions[":session"].forms.$get({ param: a })),
  });
  register(ctx, {
    name: "arise_runtime_form_reply",
    operation: "runtime_form_reply",
    shape: { id, session: id, form: id, answer: object },
    run: ({ answer, ...param }) => unwrap(c.sessions[":session"].forms[":form"].reply.$post({ param, json: { answer } })),
  });
}
