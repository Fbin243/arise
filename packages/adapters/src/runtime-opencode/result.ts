import { z } from "zod";

const Part = z.object({
  type: z.string(),
  text: z.string().optional(),
  native: z.object({ phase: z.unknown().optional() }).optional(),
});
const Message = z.object({
  id: z.string(),
  type: z.string(),
  time: z.object({ created: z.number(), completed: z.number().optional() }).optional(),
  finish: z.string().optional(),
  error: z.unknown().optional(),
  content: z.array(Part).default([]),
});

export function terminalResult(input: unknown, promptId: string): { messageId: string; text: string } {
  const messages = z.array(Message).parse(input);
  const start = messages.findIndex((message) => message.id === promptId && message.type === "user");
  if (start < 0) throw new Error("OpenCode result is not correlated with the current prompt");
  const turn = messages.slice(start + 1);
  if (turn.some((message) => message.type === "user")) throw new Error("OpenCode run was superseded by another prompt");
  const answer = turn.filter((message) => message.type === "assistant").at(-1);
  if (answer === undefined || answer.finish !== "stop" || answer.time?.completed === undefined || answer.error !== undefined) {
    throw new Error("OpenCode did not produce a completed terminal assistant response");
  }
  const parts = answer.content.filter((part) => part.type === "text");
  const phased = parts.some((part) => part.native?.phase !== undefined && part.native.phase !== null);
  if (
    parts.some(
      (part) =>
        part.native?.phase !== undefined &&
        part.native.phase !== null &&
        part.native.phase !== "commentary" &&
        part.native.phase !== "final_answer",
    )
  ) {
    throw new Error("OpenCode returned an unsupported response phase");
  }
  const final = phased ? parts.filter((part) => part.native?.phase === "final_answer") : parts;
  if (final.length === 0) throw new Error("OpenCode response contains no terminal answer");
  return { messageId: answer.id, text: final.map((part) => part.text ?? "").join("\n") };
}

export function responsePrompt(prompt: string, schema: Record<string, unknown> | undefined): string {
  if (schema === undefined) return prompt;
  return `${prompt}\n\nResponse contract: the final assistant answer must be exactly one JSON object matching this JSON Schema. Do not put progress, prose or Markdown fences in the final answer. Progress may be sent separately.\n${JSON.stringify(schema)}`;
}
