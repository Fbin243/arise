export function refFor(questId: string, slug: string | null): string {
  const id = questId.slice(0, 8);
  return slug === null ? `arise/${id}` : `arise/${slug}-${id}`;
}

export function dirNameOf(ref: string): string {
  return ref.replace(/[^a-zA-Z0-9._-]+/g, "_");
}

export function varsOf(ref: string | null): Record<string, string> {
  return ref === null ? {} : { branch: ref, "quest.branch": ref, "repo.branch": ref };
}
