import type { Provider, ProviderConnect } from "./api";

export type Method = Provider["methods"][number];
export type LoginField = NonNullable<Method["form"]>[number];
export type Answer = NonNullable<ProviderConnect["answer"]>;

export const methodKinds: Record<Method["kind"], string> = {
  key: "API key",
  oauth: "Browser sign-in",
  command: "Command sign-in",
  external: "External credentials",
  env: "Environment",
};

export function methodKey(method: Method): string {
  return `${method.kind}:${method.id}`;
}

function fieldActive(input: LoginField, answer: Answer): boolean {
  return (input.when ?? []).every((condition) => {
    const equal = answer[condition.key] === condition.value;
    return condition.op === "eq" ? equal : !equal;
  });
}

export function fieldVisible(input: LoginField, answer: Answer): boolean {
  return !input.hidden && fieldActive(input, answer);
}

export function defaultAnswer(fields: LoginField[]): Answer {
  const answer: Answer = {};
  for (const input of fields) {
    if (input.default !== undefined) answer[input.key] = input.default;
  }
  return answer;
}

export function visibleAnswer(fields: LoginField[], answer: Answer): Answer {
  const result: Answer = {};
  for (const input of fields) {
    const value = answer[input.key];
    if (fieldActive(input, answer) && input.type !== "external" && value !== undefined) result[input.key] = value;
  }
  return result;
}

export function answerError(fields: LoginField[], answer: Answer): string | undefined {
  for (const input of fields) {
    if (!fieldActive(input, answer) || input.type === "external") continue;
    const value = answer[input.key];
    const name = input.title ?? input.key;
    if (input.required && (value === undefined || value === "" || (Array.isArray(value) && value.length === 0))) return `${name} is required.`;
    if (Array.isArray(value)) {
      if (input.minItems !== undefined && value.length < input.minItems) return `${name}: choose at least ${input.minItems} values.`;
      if (input.maxItems !== undefined && value.length > input.maxItems) return `${name}: choose at most ${input.maxItems} values.`;
    }
    if (typeof value === "number" && (!Number.isFinite(value) || (input.type === "integer" && !Number.isInteger(value)))) return `${name} must be a valid ${input.type}.`;
  }
  return undefined;
}

export function safeWebUrl(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    return;
  }
  return undefined;
}

export function numericBound(value: LoginField["minimum"]): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}
