import { describe, expect, it } from "bun:test";
import { checkRoute, intakePrompt, parseIntakeReply } from "./protocol.js";

const pipelines = [
  { id: "intake", description: "routes requests" },
  { id: "general", description: "anything" },
  { id: "feature", description: "code changes" },
];

describe("intake protocol", () => {
  it("parses questions", () => {
    expect(parseIntakeReply("QUESTIONS:\n1. Which env?")).toEqual({ kind: "questions", body: "1. Which env?" });
  });

  it("parses a route", () => {
    const reply = parseIntakeReply('ROUTE: {"pipeline":"feature","title":"t","prompt":"do it"}');
    expect(reply).toEqual({ kind: "route", route: { pipeline: "feature", title: "t", prompt: "do it" } });
  });

  it("rejects replies without a marker or json", () => {
    expect(parseIntakeReply("sure").kind).toBe("invalid");
    expect(parseIntakeReply("ROUTE: nope").kind).toBe("invalid");
    expect(parseIntakeReply('ROUTE: {"pipeline":"feature"}').kind).toBe("invalid");
  });

  it("checks routes against the catalog", () => {
    const route = { pipeline: "feature", title: "t", prompt: "p" };
    expect(checkRoute(route, pipelines, "intake")).toBeNull();
    expect(checkRoute({ ...route, pipeline: "intake" }, pipelines, "intake")).toContain("intake itself");
    expect(checkRoute({ ...route, pipeline: "nope" }, pipelines, "intake")).toContain("unknown pipeline");
  });

  it("lists the catalog in the prompt", () => {
    const text = intakePrompt({
      mode: "autonomous",
      request: "fix login",
      pipelines,
      self: "intake",
      general: "general",
    });
    expect(text).toContain("feature");
    expect(text).not.toContain("Repositories");
    expect(text).toContain("fix login");
    expect(text).not.toContain("- intake");
  });
});
