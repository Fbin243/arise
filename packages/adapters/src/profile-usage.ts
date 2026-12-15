import type { ProfileUsage, ProfileUsageWindow } from "@arise/sdk/ports";
import { parseClaudeUsage } from "./profile-usage-claude.js";
import { type ClaudeHostSources, claudePlanLabel, defaultClaudeHostSources, readClaudeHostCredential } from "./profile-usage-host.js";

export interface UsageCredential {
  integrationID: string;
  value: { type: string; methodID?: string; access?: string; metadata?: Record<string, unknown> };
}

const OPENAI_TOKEN_SHARING = "chatgpt-token-sharing";

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function periodName(seconds: number): string {
  const periods: [number, string][] = [
    [18_000, "5-hour"],
    [86_400, "Daily"],
    [604_800, "Weekly"],
    [2_592_000, "Monthly"],
    [31_536_000, "Annual"],
  ];
  const known = periods.find(([duration]) => Math.abs(seconds - duration) / duration <= 0.05);
  if (known) return known[1];
  if (seconds % 86_400 === 0) return `${seconds / 86_400}-day`;
  if (seconds % 3600 === 0) return `${seconds / 3600}-hour`;
  return `${seconds}-second`;
}

function resetAt(data: Record<string, unknown> | undefined, now: number): number | undefined {
  const reset = data?.["reset_at"];
  if (typeof reset === "number" && Number.isFinite(reset) && reset > 0) return reset * 1000;
  const after = data?.["reset_after_seconds"];
  if (typeof after === "number" && Number.isFinite(after) && after >= 0) return now + after * 1000;
  return undefined;
}

function usageWindow(name: string, value: unknown, now: number): ProfileUsageWindow | undefined {
  const data = record(value);
  const percent = data?.["used_percent"];
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return undefined;
  const seconds = data?.["limit_window_seconds"];
  const duration = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  const reset = resetAt(data, now);
  return {
    name: duration === undefined ? name : periodName(duration),
    usedPercent: percent,
    ...(duration === undefined ? {} : { periodSeconds: duration }),
    ...(reset === undefined ? {} : { resetsAt: reset }),
  };
}

function windowsOf(value: unknown, now: number): ProfileUsageWindow[] {
  const rate = record(value);
  return [usageWindow("Primary", rate?.["primary_window"], now), usageWindow("Secondary", rate?.["secondary_window"], now)].filter(
    (item) => item !== undefined,
  );
}

function extraWindows(root: Record<string, unknown> | undefined, now: number): ProfileUsageWindow[] {
  const extra = root?.["additional_rate_limits"];
  const windows: ProfileUsageWindow[] = [];
  if (Array.isArray(extra))
    for (const value of extra) {
      const data = record(value);
      const scope = data?.["limit_name"] ?? data?.["title"] ?? data?.["id"];
      if (typeof scope === "string") windows.push(...windowsOf(data?.["rate_limit"] ?? data, now).map((item) => ({ ...item, scope })));
    }
  windows.push(...windowsOf(root?.["code_review_rate_limit"], now).map((item) => ({ ...item, scope: "Code review" })));
  return windows;
}

export function parseProfileUsage(value: unknown, now: number): ProfileUsage {
  const root = record(value);
  const rate = record(root?.["rate_limit"]);
  const base = windowsOf(rate, now);
  const windows = [...base, ...extraWindows(root, now)];
  if (windows.length === 0)
    return { status: "unavailable", windows: [], checkedAt: now, message: "Provider did not report quota windows." };
  const exhausted =
    rate?.["limit_reached"] === true ||
    rate?.["allowed"] === false ||
    base.some((item) => item.usedPercent >= 100 && (item.resetsAt === undefined || item.resetsAt > now));
  const plan = root?.["plan_type"];
  const credits = record(root?.["rate_limit_reset_credits"]);
  const resets = credits?.["applicable_available_count"] ?? credits?.["available_count"];
  return {
    status: exhausted ? "exhausted" : "available",
    windows,
    checkedAt: now,
    ...(typeof plan === "string" ? { plan } : {}),
    ...(typeof resets === "number" && Number.isInteger(resets) && resets >= 0 ? { resetCredits: resets } : {}),
  };
}

async function requestUsage(
  url: string,
  headers: Record<string, string>,
  request: typeof fetch,
  parse: (body: unknown, now: number) => ProfileUsage,
): Promise<ProfileUsage> {
  const now = Date.now();
  try {
    const response = await request(url, { headers, signal: AbortSignal.timeout(5000), redirect: "error" });
    if (response.status === 401)
      return {
        status: "unavailable",
        windows: [],
        checkedAt: now,
        unauthorized: true,
        message: "Sign-in expired (HTTP 401). Sign in again to restore usage and access.",
      };
    if (!response.ok)
      return {
        status: "unavailable",
        windows: [],
        checkedAt: now,
        message: `Quota endpoint returned ${response.status}; usage is unknown.`,
      };
    const body: unknown = await response.json();
    return parse(body, now);
  } catch {
    return { status: "unavailable", windows: [], checkedAt: now, message: "Quota could not be refreshed. Usage is unknown." };
  }
}

const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

function claudeHeaders(access: string): Record<string, string> {
  return { Authorization: `Bearer ${access}`, "anthropic-beta": "oauth-2025-04-20" };
}

async function claudeHostUsage(request: typeof fetch, sources: ClaudeHostSources): Promise<ProfileUsage> {
  const now = Date.now();
  const unavailable: ProfileUsage = { status: "unavailable", windows: [], checkedAt: now };
  const host = await readClaudeHostCredential(sources);
  if (!host) return { ...unavailable, message: "Claude Code sign-in was not found. Sign in with Claude Code to see usage." };
  if (host.expiresAt !== undefined && host.expiresAt <= now) {
    return { ...unavailable, message: "Claude Code sign-in has expired. Use Claude Code or sign in again to refresh usage." };
  }
  const usage = await requestUsage(CLAUDE_USAGE_URL, claudeHeaders(host.accessToken), request, parseClaudeUsage);
  if (usage.status === "unavailable" || host.subscriptionType === undefined) return usage;
  return { ...usage, plan: claudePlanLabel(host.subscriptionType) };
}

function jwtAccountId(token: string): string | undefined {
  const payload = token.split(".")[1];
  if (payload === undefined) return undefined;
  try {
    const claims = record(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    const id = record(claims?.["https://api.openai.com/auth"])?.["chatgpt_account_id"];
    return typeof id === "string" && id !== "" ? id : undefined;
  } catch {
    return undefined;
  }
}

function openaiAccountId(metadata: Record<string, unknown> | undefined, access: string): string | undefined {
  const stored = metadata?.["accountId"] ?? metadata?.["account_id"];
  return typeof stored === "string" && stored !== "" ? stored : jwtAccountId(access);
}

export function readProfileUsage(
  credential: UsageCredential,
  request: typeof fetch = fetch,
  sources: ClaudeHostSources = defaultClaudeHostSources(),
): Promise<ProfileUsage> {
  if (credential.integrationID === "claude-agent" && credential.value.type === "external") return claudeHostUsage(request, sources);
  if (!["openai", "anthropic"].includes(credential.integrationID) || credential.value.type !== "oauth" || !credential.value.access) {
    return Promise.resolve({
      status: "unavailable",
      windows: [],
      checkedAt: Date.now(),
      message: "This provider does not expose per-profile quota through Arise.",
    });
  }
  if (credential.integrationID === "anthropic") {
    return requestUsage(CLAUDE_USAGE_URL, claudeHeaders(credential.value.access), request, parseClaudeUsage);
  }
  if (credential.value.methodID === OPENAI_TOKEN_SHARING) {
    return Promise.resolve({
      status: "unavailable",
      windows: [],
      checkedAt: Date.now(),
      message: "Usage is not exposed for Sign in with ChatGPT tokens. The sign-in is valid.",
    });
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${credential.value.access}` };
  const account = openaiAccountId(credential.value.metadata, credential.value.access);
  if (account !== undefined) headers["ChatGPT-Account-Id"] = account;
  return requestUsage("https://chatgpt.com/backend-api/wham/usage", headers, request, parseProfileUsage);
}
