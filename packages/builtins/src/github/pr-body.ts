export const PR_BODY_LIMIT = 1500;

export function excerpt(text: string, limit: number): string {
  const t = text.trim();
  if (t.length <= limit) return t;
  const cut = t.slice(0, limit);
  const para = cut.lastIndexOf("\n\n");
  const line = cut.lastIndexOf("\n");
  const half = limit / 2;
  let at = limit;
  if (para > half) at = para;
  else if (line > half) at = line;
  return `${cut.slice(0, at).trimEnd()}\n\n...`;
}

export function prBody(title: string, plan: string, questId: string): string {
  const summary = excerpt(plan, PR_BODY_LIMIT);
  return `${title}\n\n${summary}\n\nQuest ${questId}`;
}
