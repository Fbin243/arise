import { type AriseApi, formatQuestLine, formatWorktree, type QuestView } from "@arise/cli";

export interface ToolContext {
  client: AriseApi;
}

export async function resolveQuestId(client: AriseApi, prefix: string): Promise<string> {
  const hits = (await client.quests()).filter((q) => q.id.startsWith(prefix));
  const [hit] = hits;
  if (hits.length !== 1 || hit === undefined) throw new Error(hits.length > 0 ? `ambiguous quest id ${prefix}` : `no quest ${prefix}`);
  return hit.id;
}

export async function listQuests(client: AriseApi): Promise<string> {
  const list = await client.quests();
  return list.length === 0 ? "no quests" : list.map(formatQuestLine).join("\n");
}

export function describeQuest(q: QuestView & { events: { kind: string; detail: string }[] }): string {
  const lines = [formatQuestLine(q)];
  const asking = q.facts["plan.state"] === "asking" ? q.facts["plan.questions"] : undefined;
  if (typeof asking === "string") lines.push(`\nQuestions awaiting answers:\n${asking}`);
  const plan = q.facts["plan.text"];
  if (q.facts["plan.state"] === "approval" && typeof plan === "string") lines.push(`\nPlan awaiting approval:\n${plan}`);
  const recent = q.events.slice(-12).map((e) => `${e.kind}: ${e.detail}`);
  if (recent.length > 0) lines.push(`\nRecent events:\n${recent.join("\n")}`);
  return lines.join("\n");
}

export async function showQuest(client: AriseApi, prefix: string): Promise<string> {
  return describeQuest(await client.quest(await resolveQuestId(client, prefix)));
}

export async function questLogs(client: AriseApi, prefix: string): Promise<string> {
  const lines = await client.activity(await resolveQuestId(client, prefix));
  return lines.length === 0 ? "no activity yet" : lines.map((l) => `${l.agent} ${l.kind === "tool" ? ">" : "-"} ${l.text}`).join("\n");
}

export async function startQuest(
  client: AriseApi,
  prompt: string,
  repo: string | undefined,
  planMode?: "grill" | "direct",
): Promise<string> {
  const { id } = await client.start(repo, prompt, {
    source: "mcp",
    ...(planMode === undefined ? {} : { facts: { "plan.mode": planMode } }),
  });
  return `quest ${id.slice(0, 8)} accepted`;
}

export type QuestAction = "approve" | "reject" | "stop" | "retry";

export async function actOnQuest(client: AriseApi, action: QuestAction, prefix: string): Promise<string> {
  const id = await resolveQuestId(client, prefix);
  if (action === "approve") await client.approve(id);
  else if (action === "reject") await client.reject(id);
  else if (action === "stop") await client.stopQuest(id);
  else await client.retry(id);
  return `${action} sent for ${id.slice(0, 8)}`;
}

export type SayKind = "answer" | "feedback" | "steer";

export async function decideQuest(client: AriseApi, prefix: string, choice: string, note?: string): Promise<string> {
  const id = await resolveQuestId(client, prefix);
  await client.decide(id, choice, note);
  return `decision sent for ${id.slice(0, 8)}`;
}

export async function messageQuest(client: AriseApi, prefix: string, text: string): Promise<string> {
  const id = await resolveQuestId(client, prefix);
  await client.message(id, text);
  return `message sent to ${id.slice(0, 8)}`;
}

export async function restartQuest(client: AriseApi, prefix: string, fromStart = false): Promise<string> {
  const id = await resolveQuestId(client, prefix);
  await client.restart(id, fromStart);
  return `restart sent for ${id.slice(0, 8)}`;
}

export async function sayToQuest(client: AriseApi, kind: SayKind, prefix: string, text: string): Promise<string> {
  const id = await resolveQuestId(client, prefix);
  if (kind === "answer") await client.answer(id, text);
  else if (kind === "feedback") await client.feedback(id, text);
  else await client.steer(id, text);
  return `${kind} sent to ${id.slice(0, 8)}`;
}

export async function listRepos(client: AriseApi): Promise<string> {
  const repos = await client.repos();
  return repos.length === 0 ? "no repos" : repos.map((r) => `${r.name}  ${r.path}`).join("\n");
}

export async function listModels(client: AriseApi): Promise<string> {
  const { available } = await client.models();
  return available.map((m) => `${m.ref}  ${m.name}`).join("\n");
}

export async function listWorktrees(client: AriseApi, prefix: string): Promise<string> {
  const list = await client.worktrees(await resolveQuestId(client, prefix));
  return list.map(formatWorktree).join("\n");
}

export async function stopAll(client: AriseApi): Promise<string> {
  await client.stopAll();
  return "STOP file written; all quests halted";
}

export async function resume(client: AriseApi): Promise<string> {
  await client.resume();
  return "resumed";
}
