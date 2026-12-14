import { expect, test } from "bun:test";
import { parseProfileUsage, readProfileUsage } from "./profile-usage.js";
import type { ClaudeHostSources } from "./profile-usage-host.js";

test("quota windows preserve actual percentages and reset times", () => {
  expect(parseProfileUsage({ rate_limit: { allowed: true, primary_window: { used_percent: 23, reset_at: 200 } } }, 10)).toEqual({
    status: "available",
    windows: [{ name: "Primary", usedPercent: 23, resetsAt: 200_000 }],
    checkedAt: 10,
  });
  expect(parseProfileUsage({ rate_limit: { limit_reached: true, secondary_window: { used_percent: 100 } } }, 10).status).toBe("exhausted");
  for (const percent of [Number.NaN, 101, -1, "30", undefined]) {
    expect(parseProfileUsage({ rate_limit: { primary_window: { used_percent: percent } } }, 10).status).toBe("unavailable");
  }
  expect(parseProfileUsage(null, 10).windows).toEqual([]);
});

test("OpenAI periods come from window lengths, including additional limits and reported resets", () => {
  const usage = parseProfileUsage(
    {
      plan_type: "pro",
      rate_limit: {
        primary_window: { used_percent: 10, limit_window_seconds: 604_800, reset_after_seconds: 60 },
        secondary_window: { used_percent: 25, limit_window_seconds: 18_000, reset_at: 200 },
      },
      additional_rate_limits: [
        { limit_name: "Spark", rate_limit: { primary_window: { used_percent: 100, limit_window_seconds: 2_592_000 } } },
      ],
      code_review_rate_limit: { primary_window: { used_percent: 100, limit_window_seconds: 86_400 } },
      rate_limit_reset_credits: { applicable_available_count: 2, available_count: 8 },
    },
    1000,
  );
  expect(usage).toMatchObject({ status: "available", plan: "pro", resetCredits: 2 });
  expect(usage.windows).toEqual([
    { name: "Weekly", usedPercent: 10, periodSeconds: 604_800, resetsAt: 61_000 },
    { name: "5-hour", usedPercent: 25, periodSeconds: 18_000, resetsAt: 200_000 },
    { name: "Monthly", usedPercent: 100, periodSeconds: 2_592_000, scope: "Spark" },
    { name: "Daily", usedPercent: 100, periodSeconds: 86_400, scope: "Code review" },
  ]);
  for (const [seconds, name] of [
    [31_536_000, "Annual"],
    [172_800, "2-day"],
    [7200, "2-hour"],
    [99, "99-second"],
  ] as const) {
    expect(
      parseProfileUsage({ rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: seconds } } }, 100).windows[0]?.name,
    ).toBe(name);
  }
  expect(
    parseProfileUsage({ additional_rate_limits: [null, { title: "Model", primary_window: { used_percent: 10 } }] }, 10).windows[0]?.scope,
  ).toBe("Model");
  expect(
    parseProfileUsage(
      {
        rate_limit: { primary_window: { used_percent: 5, reset_at: -1, reset_after_seconds: -1 } },
        rate_limit_reset_credits: { available_count: -2 },
      },
      100,
    ).resetCredits,
  ).toBeUndefined();
});

function request(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): typeof fetch {
  return Object.assign(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => handler(String(url), init), {
    preconnect: fetch.preconnect,
  });
}

test("quota reads use only the fixed provider endpoint and never expose credentials", async () => {
  const usage = await readProfileUsage(
    { integrationID: "openai", value: { type: "oauth", access: "test-secret", metadata: { accountId: "account" } } },
    request((url, init) => {
      expect(url).toBe("https://chatgpt.com/backend-api/wham/usage");
      expect(init?.headers).toEqual({ Authorization: "Bearer test-secret", "ChatGPT-Account-Id": "account" });
      expect(init?.redirect).toBe("error");
      return Response.json({ rate_limit: { primary_window: { used_percent: 5 } } });
    }),
  );
  expect(usage.status).toBe("available");
  expect(JSON.stringify(usage)).not.toContain("test-secret");
});

test("browser sign-in tokens without stored metadata send the account id from the access token claims", async () => {
  const claims = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-from-jwt" } })).toString(
    "base64url",
  );
  const access = `header.${claims}.signature`;
  const seen: unknown[] = [];
  const usage = await readProfileUsage(
    { integrationID: "openai", value: { type: "oauth", access, metadata: {} } },
    request((_url, init) => {
      seen.push(init?.headers);
      return Response.json({ rate_limit: { primary_window: { used_percent: 5 } } });
    }),
  );
  expect(seen).toEqual([{ Authorization: `Bearer ${access}`, "ChatGPT-Account-Id": "acct-from-jwt" }]);
  expect(usage.status).toBe("available");
});

test("opaque OpenAI tokens without metadata send no account header", async () => {
  const seen: unknown[] = [];
  await readProfileUsage(
    { integrationID: "openai", value: { type: "oauth", access: "not-a-jwt" } },
    request((_url, init) => {
      seen.push(init?.headers);
      return Response.json({});
    }),
  );
  expect(seen).toEqual([{ Authorization: "Bearer not-a-jwt" }]);
});

test("Claude OAuth usage uses its own fixed endpoint and headers", async () => {
  const usage = await readProfileUsage(
    { integrationID: "anthropic", value: { type: "oauth", access: "claude-secret", metadata: { accountId: "not-an-openai-account" } } },
    request((url, init) => {
      expect(url).toBe("https://api.anthropic.com/api/oauth/usage");
      expect(init?.headers).toEqual({ Authorization: "Bearer claude-secret", "anthropic-beta": "oauth-2025-04-20" });
      expect(init?.redirect).toBe("error");
      return Response.json({ seven_day: { utilization: 50 } });
    }),
  );
  expect(usage.windows[0]?.name).toBe("Weekly");
  expect(JSON.stringify(usage)).not.toContain("claude-secret");
  expect((await readProfileUsage({ integrationID: "anthropic", value: { type: "key", access: "not-oauth" } })).status).toBe("unavailable");
});

test("unsupported, denied and failed quota reads remain unknown rather than zero", async () => {
  const credential = { integrationID: "openai", value: { type: "oauth", access: "test-secret" } };
  expect((await readProfileUsage({ ...credential, integrationID: "other" })).status).toBe("unavailable");
  expect(
    (
      await readProfileUsage(
        credential,
        request(() => new Response(null, { status: 401 })),
      )
    ).message,
  ).toContain("401");
  const failed = await readProfileUsage(
    credential,
    request(() => {
      throw new Error("test-secret");
    }),
  );
  expect(failed.status).toBe("unavailable");
  expect(JSON.stringify(failed)).not.toContain("test-secret");
});

function hostSources(text: string | undefined): ClaudeHostSources {
  return { platform: "darwin", configDir: "/cfg", keychain: async () => text, readFile: async () => undefined };
}

function hostCredential(expiresAt: number): string {
  return JSON.stringify({ claudeAiOauth: { accessToken: "host-secret", expiresAt, subscriptionType: "max" } });
}

test("Claude Code logins read usage with the host token and label the subscription", async () => {
  const usage = await readProfileUsage(
    { integrationID: "claude-agent", value: { type: "external" } },
    request((url, init) => {
      expect(url).toBe("https://api.anthropic.com/api/oauth/usage");
      expect(init?.headers).toEqual({ Authorization: "Bearer host-secret", "anthropic-beta": "oauth-2025-04-20" });
      expect(init?.redirect).toBe("error");
      return Response.json({ five_hour: { utilization: 12 }, seven_day: { utilization: 40 } });
    }),
    hostSources(hostCredential(Date.now() + 60_000)),
  );
  expect(usage).toMatchObject({ status: "available", plan: "Max" });
  expect(usage.windows.map((window) => window.usedPercent)).toEqual([12, 40]);
  expect(JSON.stringify(usage)).not.toContain("host-secret");
});

test("Claude Code logins report missing or expired host credentials without a request or zero quota", async () => {
  let calls = 0;
  const counting = request(() => {
    calls += 1;
    return Response.json({});
  });
  const credential = { integrationID: "claude-agent", value: { type: "external" } };
  const missing = await readProfileUsage(credential, counting, hostSources(undefined));
  const expired = await readProfileUsage(credential, counting, hostSources(hostCredential(1)));
  expect(missing).toMatchObject({ status: "unavailable", windows: [] });
  expect(missing.message).toContain("not found");
  expect(expired).toMatchObject({ status: "unavailable", windows: [] });
  expect(expired.message).toContain("expired");
  expect(calls).toBe(0);
});

test("Claude Code logins keep failures unknown and skip a plan without usage", async () => {
  const credential = { integrationID: "claude-agent", value: { type: "external" } };
  const denied = await readProfileUsage(
    credential,
    request(() => new Response(null, { status: 401 })),
    hostSources(hostCredential(Date.now() + 60_000)),
  );
  expect(denied).toMatchObject({ status: "unavailable", windows: [] });
  expect(denied.plan).toBeUndefined();
  expect(JSON.stringify(denied)).not.toContain("host-secret");
  const bare = await readProfileUsage(
    credential,
    request(() => Response.json({ seven_day: { utilization: 1 } })),
    hostSources(JSON.stringify({ claudeAiOauth: { accessToken: "host-secret" } })),
  );
  expect(bare.status).toBe("available");
  expect(bare.plan).toBeUndefined();
});

test("claude-agent credentials that are not external stay unsupported", async () => {
  const usage = await readProfileUsage({ integrationID: "claude-agent", value: { type: "key" } });
  expect(usage.message).toContain("does not expose");
});

test("Sign in with ChatGPT tokens skip the ChatGPT quota endpoint that rejects them and are not marked unauthorized", async () => {
  const seen: string[] = [];
  const fetcher = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      seen.push(String(input));
      return new Response("{}", { status: 401 });
    },
    { preconnect: fetch.preconnect },
  );
  const usage = await readProfileUsage(
    { integrationID: "openai", value: { type: "oauth", methodID: "chatgpt-token-sharing", access: "token" } },
    fetcher,
  );
  expect(seen).toEqual([]);
  expect(usage).toMatchObject({ status: "unavailable", windows: [] });
  expect(usage.unauthorized).toBeUndefined();
  expect(usage.message).toContain("Sign in with ChatGPT");
  const legacy = await readProfileUsage(
    { integrationID: "openai", value: { type: "oauth", methodID: "chatgpt-browser", access: "token" } },
    fetcher,
  );
  expect(seen).toEqual(["https://chatgpt.com/backend-api/wham/usage"]);
  expect(legacy.unauthorized).toBe(true);
});
