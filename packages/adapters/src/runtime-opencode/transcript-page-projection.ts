import { z } from "zod";
import type { TranscriptPageMessage } from "@arise/sdk/ports";

const part = z.object({ type: z.string(), text: z.string().optional() });
const message = z.object({
  id: z.string().min(1).max(256),
  type: z.string().max(80),
  time: z.object({ created: z.number().finite() }),
  text: z.string().optional(),
  content: z.array(part).optional(),
});

const response = z.object({
  data: z.array(message),
  cursor: z.object({ next: z.string().min(1).max(2048).nullish() }),
});

function redact(text: string): string {
  return text
    .replace(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z]+ )?PRIVATE KEY-----/g, "[REDACTED]")
    .replace(/\beyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\b/g, "[REDACTED]")
    .replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, "[REDACTED]")
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{8,}/g, "[REDACTED]")
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization)\s*["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi,
      "$1[REDACTED]",
    )
    .replace(/https?:\/\/[^\s"'<>]+/g, (value) => {
      try {
        const url = new URL(value);
        url.username = "";
        url.password = "";
        url.search = "";
        url.hash = "";
        return url.toString();
      } catch {
        return "[REDACTED URL]";
      }
    });
}

function project(value: z.infer<typeof message>): TranscriptPageMessage {
  const text =
    value.type === "assistant"
      ? (value.content ?? [])
          .filter((item) => item.type === "text")
          .map((item) => item.text ?? "")
          .join("\n")
      : promptText(value);
  const safe = redact(text);
  return {
    id: value.id,
    type: value.type,
    created: value.time.created,
    text: safe.slice(0, 4000),
    truncated: safe.length > 4000,
  };
}

function promptText(value: z.infer<typeof message>): string {
  if (value.type === "user" || value.type === "synthetic") return value.text ?? "";
  return "";
}

export function projectTranscriptPage(value: unknown, limit: number) {
  const count = z.object({ data: z.array(z.unknown()).max(limit) }).safeParse(value);
  if (!count.success) return null;
  const parsed = response.safeParse(value);
  if (!parsed.success) return null;
  return { messages: parsed.data.data.map(project), next: parsed.data.cursor.next ?? null };
}
