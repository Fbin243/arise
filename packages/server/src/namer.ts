export function completionNamer(
  complete: (model: string, prompt: string) => Promise<string>,
  model: string,
): (prompt: string) => Promise<string | null> {
  return async (prompt) => {
    const text = await Promise.race([
      complete(
        model,
        `Write a git branch slug for this task: lowercase words joined by hyphens, at most 24 characters, no prefix. Reply with the slug only.\n\n${prompt.slice(0, 600)}`,
      ),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error("naming timeout")), 20000)),
    ]);
    const slug = (text.trim().split("\n")[0] ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return slug || null;
  };
}
