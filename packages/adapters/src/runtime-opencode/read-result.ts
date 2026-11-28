import { terminalResult } from "./result.js";

interface ResultHost {
  sessions: { context(input: { sessionID: string }): Promise<unknown> };
  message: {
    list(input: { sessionID: string; limit: number; order?: "asc"; cursor?: string }): Promise<{
      data: unknown[];
      cursor: { next?: string | null };
    }>;
  };
}

function containsPrompt(input: unknown, promptId: string): boolean {
  return (
    Array.isArray(input) &&
    input.some(
      (item: unknown) =>
        typeof item === "object" && item !== null && "id" in item && item.id === promptId && "type" in item && item.type === "user",
    )
  );
}

export async function readResult(host: ResultHost, sessionID: string, promptId: string) {
  const context: unknown = await host.sessions.context({ sessionID });
  if (containsPrompt(context, promptId)) return terminalResult(context, promptId);
  const messages: unknown[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    const response = await host.message.list({
      sessionID,
      limit: 200,
      ...(cursor === undefined ? { order: "asc" as const } : { cursor }),
    });
    messages.push(...response.data);
    const next = response.cursor.next;
    if (next === undefined || next === null) return terminalResult(messages, promptId);
    if (cursors.has(next)) throw new Error("OpenCode result history repeated a cursor");
    cursors.add(next);
    cursor = next;
  }
  throw new Error("OpenCode result history exceeded the pagination limit");
}
