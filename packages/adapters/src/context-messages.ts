export interface ContextMessage {
  type: string;
  content: { type: string; text: string }[];
  error: string | undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function textOf(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  return typeof field === "string" ? field : undefined;
}

export function contextMessages(input: unknown): ContextMessage[] {
  if (!Array.isArray(input)) throw new Error("invalid session context: expected messages");
  return input.map((value: unknown) => {
    const item = record(value);
    const type = item === undefined ? undefined : textOf(item, "type");
    if (item === undefined || type === undefined) throw new Error("invalid session context message");
    const content = Array.isArray(item["content"]) ? item["content"] : [];
    const error = record(item["error"]);
    return {
      type,
      content: content.flatMap((part: unknown) => {
        const entry = record(part);
        const partType = entry === undefined ? undefined : textOf(entry, "type");
        return entry === undefined || partType === undefined ? [] : [{ type: partType, text: textOf(entry, "text") ?? "" }];
      }),
      error: error === undefined ? undefined : textOf(error, "message"),
    };
  });
}
