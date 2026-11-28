import { describe, expect, it } from "bun:test";
import { checkRoute, routerPrompt, parseRouterReply, retryPrompt } from "./protocol.js";

const pipelines = [
  { id: "router", description: "routes requests" },
  { id: "general", description: "anything" },
  { id: "feature", description: "code changes" },
];

describe("router protocol", () => {
  it("parses questions", () => {
    expect(parseRouterReply("QUESTIONS:\n1. Which env?")).toEqual({ kind: "questions", body: "1. Which env?" });
  });
  it("parses a route with confidence", () => {
    expect(parseRouterReply('ROUTE: {"pipeline":"feature","title":"t","prompt":"do it","confidence":0.9}')).toEqual({
      kind: "route",
      route: { pipeline: "feature", title: "t", prompt: "do it", confidence: 0.9 },
    });
  });
  it("rejects malformed replies and missing or out-of-range confidence", () => {
    for (const text of [
      "sure",
      "ROUTE: nope",
      "ROUTE: []",
      'ROUTE: {"pipeline":"feature"}',
      'ROUTE: {"pipeline":"feature","prompt":"p","confidence":2}',
      'ROUTE: {"prompt":"p","confidence":1}',
      'ROUTE: {"pipeline":"feature","confidence":1}',
      'I am checking.\nROUTE: {"pipeline":"feature","prompt":"p","confidence":1}',
      'ROUTE: prefix {"pipeline":"feature","prompt":"p","confidence":1}',
      'ROUTE: {"pipeline":"feature","prompt":"p","confidence":1} trailing',
      'ROUTE: ```json\n{"pipeline":"feature","prompt":"p","confidence":1}\n```',
    ])
      expect(parseRouterReply(text).kind).toBe("invalid");
    expect(retryPrompt("bad")).toContain("bad");
  });
  it("checks routes against the allowed catalog", () => {
    const route = { pipeline: "feature", title: "t", prompt: "p", confidence: 1 };
    expect(checkRoute(route, pipelines, "router")).toBeNull();
    expect(checkRoute({ ...route, pipeline: "router" }, pipelines, "router")).toContain("router itself");
    expect(checkRoute({ ...route, pipeline: "nope" }, pipelines, "router")).toContain("unknown pipeline");
  });
  it("lists the catalog and confidence protocol in the prompt", () => {
    const text = routerPrompt({ mode: "autonomous", request: "fix login", pipelines, self: "router" });
    expect(text).toContain("feature");
    expect(text).toContain("confidence");
    expect(text).not.toContain("Repositories");
    expect(text).toContain("fix login");
    expect(text).not.toContain("- router");
  });
});
