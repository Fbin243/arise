interface ErrorInfo {
  type?: string;
  message: string;
  status?: number;
  response?: { body: string };
  retryAfterMs?: number;
}

export function claudeQuota(error: ErrorInfo): ErrorInfo {
  if (error.status !== undefined) return error;
  const subscription = /^Claude Code subscription limit reached(?: \([^)]*\))?\./.test(error.message);
  const reset = /^You['’]ve hit your (?:usage )?limit(?:\s|[·.,]).*\bresets\b/i.test(error.message);
  if (!subscription && !reset) return error;
  const time = /Resets at (\S+)\./.exec(error.message)?.[1];
  const until = time === undefined ? Number.NaN : Date.parse(time);
  return {
    ...error,
    type: "usage_limit_reached",
    status: 429,
    ...(Number.isFinite(until) && until > Date.now() ? { retryAfterMs: until - Date.now() } : {}),
  };
}
