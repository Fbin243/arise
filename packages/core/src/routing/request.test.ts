import { expect, test } from "bun:test";
import { RejectedSchema, RequestSchema, RouteDecisionSchema, routingEventProblem } from "./request.js";

test("request payloads normalize mode without introducing a second event envelope", () => {
  for (const source of ["cli", "mcp", "http", "module", "chat"])
    expect(RequestSchema.parse({ source, text: " hello " })).toMatchObject({ mode: "interactive", text: "hello" });
  for (const source of ["webhook:a", "cron:a", "watch:a"]) expect(RequestSchema.parse({ source, text: "hello" }).mode).toBe("autonomous");
  expect(RequestSchema.parse({ source: "cron:a", text: "x", mode: "interactive" }).mode).toBe("interactive");
  expect(
    RequestSchema.parse({
      source: "webhook:a",
      text: "x",
      channel: "support",
      repo: "/work",
      labels: { team: "a" },
      actor: "a",
      pipeline: "p",
      attachments: [{ url: "https://example.com/a" }],
      body: { n: 1 },
      headers: { x: "y" },
      query: { q: "a" },
      facts: { n: 2 },
    }).body,
  ).toEqual({ n: 1 });
  for (const payload of [{}, { source: "", text: "x" }, { source: "cli", text: "x", key: "k" }])
    expect(RequestSchema.safeParse(payload).success).toBe(false);
});

test("a request may carry an empty text when a module starts a pipeline without a prompt", () => {
  expect(RequestSchema.parse({ source: "cron:a", text: "  ", pipeline: "p" }).text).toBe("");
});

test("rejected requests preserve problems and default legacy payloads to empty problems", () => {
  const legacy = { request: "e", error: "no route", suggestions: ["p"] };
  const current = { ...legacy, problems: ["route script failed"] };
  expect(RejectedSchema.parse(current)).toEqual(current);
  expect(RejectedSchema.parse(legacy)).toEqual({ ...legacy, problems: [] });
  expect(RejectedSchema.safeParse({ ...legacy, problems: [42] }).success).toBe(false);
});

test("routing event shapes and sources are validated", () => {
  const request = { source: "cli", text: "x" };
  expect(routingEventProblem("custom.x", {}, "script")).toBeNull();
  expect(routingEventProblem("request.received", request, "script")).toContain("reserved");
  expect(routingEventProblem("request.received", request, "ingress:cli")).toBeNull();
  expect(routingEventProblem("request.received", {}, "ingress:http")).toContain("source");
  expect(routingEventProblem("request.unknown", {}, "ingress:http")).toContain("unknown");
  const route = { by: "static", rule: "a", request: "e1" };
  expect(routingEventProblem("quest.routed", { questId: "q", pipeline: "p", route }, "ingress:http")).toBeNull();
  expect(routingEventProblem("quest.routed", {}, "ingress:http")).toContain("questId");
  expect(routingEventProblem("request.rejected", { request: "e", error: "no route", suggestions: ["p"] }, "ingress:http")).toBeNull();
  expect(RouteDecisionSchema.parse({ ...route, by: "llm", confidence: 0.7 }).confidence).toBe(0.7);
  expect(RouteDecisionSchema.safeParse({ ...route, confidence: 2 }).success).toBe(false);
});
