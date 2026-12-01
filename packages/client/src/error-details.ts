export type ErrorDetailValue = string | number | boolean | null | ErrorDetailValue[] | { [key: string]: ErrorDetailValue };

export interface ApiErrorDetails {
  code?: string;
  needsConfirm?: boolean;
  reasons?: string[];
  problems?: ErrorDetailValue[];
  suggestions?: ErrorDetailValue;
  issues?: ErrorDetailValue[];
  matches?: string[];
  truncated?: boolean;
  completeness?: "complete" | "more" | "unknown";
  actionNeeded?: string;
}

const sensitiveKey =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|password|passwd|secret|client[-_]?secret|api[-_]?key|(?:api|access|refresh|bearer|auth)[-_]?token|token|credentials?|private[-_]?key|key|answer)$/i;
const credentialAssignment =
  /\b((?:api[-_]?key|(?:api|access|refresh|bearer|auth)[-_]?token|token|password|passwd|secret|client[-_]?secret|authorization|credentials?|code|answer)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi;

function redactText(value: string, secrets: string[]): string {
  let result = value;
  for (const secret of secrets) result = result.replaceAll(secret, "[REDACTED]");
  return result
    .replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, "$1 [REDACTED]")
    .replace(credentialAssignment, "$1[REDACTED]")
    .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[REDACTED]@")
    .replace(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z]+ )?PRIVATE KEY-----/g, "[REDACTED]")
    .replace(/\beyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\b/g, "[REDACTED]")
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{8,}|gh[pousr]_[a-zA-Z0-9_]{8,})\b/g, "[REDACTED]");
}

function collectSecrets(value: unknown, secrets: string[], depth: number): void {
  if (depth > 20 || typeof value !== "object" || value === null) return;
  for (const [key, item] of Object.entries(value)) {
    if (sensitiveKey.test(key) && typeof item === "string" && item.length > 0) secrets.push(item);
    else collectSecrets(item, secrets, depth + 1);
  }
}

function safeValue(value: unknown, secrets: string[], depth: number): ErrorDetailValue {
  if (depth > 20) return "[TRUNCATED]";
  if (typeof value === "string") return redactText(value, secrets);
  if (typeof value === "boolean" || value === null) return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item: unknown) => safeValue(item, secrets, depth + 1));
  if (typeof value !== "object") return null;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      redactText(key, secrets),
      sensitiveKey.test(key) ? "[REDACTED]" : safeValue(item, secrets, depth + 1),
    ]),
  );
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined;
}

function values(value: unknown, secrets: string[]): ErrorDetailValue[] | undefined {
  return Array.isArray(value) ? value.map((item: unknown) => safeValue(item, secrets, 0)) : undefined;
}

function nativeCode(body: object, secrets: string[]): ApiErrorDetails {
  if (!("code" in body) || typeof body.code !== "string") return {};
  const code = redactText(body.code, secrets);
  return /^[a-zA-Z][a-zA-Z0-9_-]{0,127}$/.test(code) ? { code } : {};
}

function pageDetails(body: object, secrets: string[]): ApiErrorDetails {
  const details = nativeCode(body, secrets);
  if ("matches" in body) {
    const matches = strings(body.matches);
    if (matches) details.matches = matches.map((match) => redactText(match, secrets));
  }
  if ("truncated" in body && typeof body.truncated === "boolean") details.truncated = body.truncated;
  if ("completeness" in body) {
    const value = body.completeness;
    if (value === "complete" || value === "more" || value === "unknown") details.completeness = value;
  }
  if ("actionNeeded" in body && typeof body.actionNeeded === "string") details.actionNeeded = redactText(body.actionNeeded, secrets);
  return details;
}

export function errorDetails(body: unknown): { message?: string; details: ApiErrorDetails } {
  if (typeof body !== "object" || body === null) return { details: {} };
  const secrets: string[] = [];
  collectSecrets(body, secrets, 0);
  const details = pageDetails(body, secrets);
  if ("needsConfirm" in body && typeof body.needsConfirm === "boolean") details.needsConfirm = body.needsConfirm;
  const reasons = "reasons" in body ? strings(body.reasons) : undefined;
  const problems = "problems" in body ? values(body.problems, secrets) : undefined;
  const issues = "issues" in body ? values(body.issues, secrets) : undefined;
  if (reasons) details.reasons = reasons.map((reason) => redactText(reason, secrets));
  if (problems) details.problems = problems;
  if (issues) details.issues = issues;
  if ("suggestions" in body) details.suggestions = safeValue(body.suggestions, secrets, 0);
  const message = "error" in body && typeof body.error === "string" ? redactText(body.error, secrets) : undefined;
  return message === undefined ? { details } : { message, details };
}

export function redactDiagnostics(value: unknown): ErrorDetailValue {
  const secrets: string[] = [];
  collectSecrets(value, secrets, 0);
  return safeValue(value, secrets, 0);
}

export function errorCode(status: number): string {
  switch (status) {
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 409:
      return "conflict";
    case 422:
      return "validation_failed";
    case 501:
      return "not_implemented";
    default:
      return "http_error";
  }
}
