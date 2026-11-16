import { generateText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";

export function anthropicNamer(model: string): (prompt: string) => Promise<string | null> {
  const id = model.replace(/^anthropic\//, "");
  return async (prompt) => {
    const r = await generateText({
      model: anthropic(id),
      abortSignal: AbortSignal.timeout(8000),
      prompt: `Write a git branch slug for this task: lowercase words joined by hyphens, at most 24 characters, no prefix. Reply with the slug only.\n\n${prompt.slice(0, 600)}`,
    });
    const slug = r.text.trim().split("\n")[0]!.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    return slug || null;
  };
}
