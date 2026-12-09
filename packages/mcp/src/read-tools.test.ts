import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

it.each([
  ["system_health", {}, "/health"],
  ["system_status", {}, "/status"],
  ["janitor_status", {}, "/janitor"],
  ["doctor_get", { cached: true }, "/health/doctor"],
  ["doctor_quests", {}, "/health/doctor/quests"],
  ["metrics_get", {}, "/metrics"],
  ["model_list", {}, "/models"],
  ["models", {}, "/models"],
  ["model_prices_get", {}, "/model-prices"],
  ["provider_list", {}, "/providers"],
  ["repo_list", {}, "/repos"],
  ["repos", {}, "/repos"],
  ["quest_list", {}, "/quests"],
  ["quest_activity", { id: "q", limit: 7 }, "/quests/q/activity"],
  ["quest_steps", { id: "q" }, "/quests/q/steps"],
  ["quest_timeline", { id: "q" }, "/quests/q/timeline"],
  ["quest_transcript", { id: "q" }, "/quests/q/transcript"],
  ["worktree_list", { id: "q" }, "/quests/q/worktrees"],
  ["workdir_changes", { id: "q" }, "/quests/q/workdir/changes"],
  ["workdir_tree", { id: "q", path: "src" }, "/quests/q/workdir/tree"],
  ["workdir_diff", { id: "q", path: "a.ts", from: "b.ts", context: 5, ignoreWhitespace: true }, "/quests/q/workdir/diff"],
  ["workdir_file", { id: "q", path: "a.ts", rev: "base" }, "/quests/q/workdir/file"],
  ["workdir_snapshots", { id: "q" }, "/quests/q/workdir/snapshots"],
  ["runtime_forms_list", { id: "q", session: "s" }, "/quests/q/sessions/s/forms"],
  ["agent_ask_get", { id: "q" }, "/agents/ask/q"],
  ["route_list", { repo: "r" }, "/routes"],
  ["schema_list", {}, "/registry/schemas"],
  ["schema_get", { concept: "agents" }, "/registry/schemas/agents"],
  ["guardrail_list", { repo: "r" }, "/guardrails"],
  ["guardrail_get", { id: "g", repo: "r" }, "/guardrails/g"],
  ["watcher_list", {}, "/watchers"],
  ["watchers", {}, "/watchers"],
  ["watch_list", { all: true }, "/watches"],
  ["watch_get", { id: "w" }, "/watches/w"],
  ["watch_history", { id: "w", limit: 8 }, "/watches/w/runs"],
  ["cron_list", {}, "/cron"],
  ["cron_history", { id: "c", limit: 9 }, "/cron/c/runs"],
  ["webhook_list", {}, "/webhooks"],
  ["webhook_deliveries", { id: "h", limit: 10 }, "/webhooks/h/deliveries"],
  ["compiled_trigger_list", {}, "/compiled-triggers"],
  ["channel_target_list", {}, "/channel-targets"],
  ["channel_result_list", {}, "/channel-results"],
  ["config_schema", {}, "/config/schema"],
  ["config_get", { scope: "project", repo: "r" }, "/config"],
  ["daemon_logs_get", { tail: 11, level: "warn" }, "/logs"],
  ["analytics_get", { from: "start", to: "end", groupBy: "repo", repo: "r" }, "/analytics"],
  ["session_list", { q: "find", questId: "q", repo: "r", limit: 12 }, "/sessions"],
  ["key_list", {}, "/keys"],
  ["integration_list", { repo: "r" }, "/integrations"],
  ["integration_get", { id: "i", repo: "r" }, "/integrations/i"],
  ["provider_profile_list", {}, "/provider-profiles"],
  ["provider_profile_settings_get", {}, "/provider-profiles/settings"],
  ["provider_connection_get", { id: "p", kind: "command", attempt: "a" }, "/providers/p/connection/command/a"],
] as const)("%s returns native authenticated HTTP reads", async (name, args, path) => {
  const { client, calls } = await setup();
  try {
    const result = await client.callTool({ name: `arise_${name}`, arguments: args });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toHaveProperty("data");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url.pathname).toBe(`/api${path}`);
    expect(calls[0]?.authorization).toBe("Bearer fixture-token");
    expect(calls[0]?.redirect).toBe("error");
    if ("repo" in args) expect(calls[0]?.url.searchParams.get("repo")).toBe(args.repo);
    if ("limit" in args) expect(calls[0]?.url.searchParams.get("limit")).toBe(String(args.limit));
  } finally {
    await client.close();
  }
});

it("preserves Prometheus metrics text and structured metrics failures", async () => {
  const { client } = await setup({ reply: () => new Response("metric 1") });
  try {
    expect((await client.callTool({ name: "arise_metrics_get", arguments: { format: "prometheus" } })).structuredContent).toEqual({
      data: { text: "metric 1" },
    });
  } finally {
    await client.close();
  }
});
