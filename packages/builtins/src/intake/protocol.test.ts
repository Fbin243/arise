import { describe, expect, it } from "bun:test";
import { checkRoute, intakePrompt, parseIntakeReply } from "./protocol.js";

const pipelines = [
  { id: "intake", description: "routes requests" },
  { id: "general", description: "anything" },
  { id: "feature", description: "code changes" },
];
const repos = [{ id: "1", name: "app", path: "/src/app" }];

describe("intake protocol", () => {
  it("parses questions", () => {
    expect(parseIntakeReply("QUESTIONS:\n1. Which env?")).toEqual({ kind: "questions", body: "1. Which env?" });
  });

  it("parses a route", () => {
    const reply = parseIntakeReply('ROUTE: {"pipeline":"feature","repo":"app","title":"t","prompt":"do it"}');
    expect(reply).toEqual({ kind: "route", route: { pipeline: "feature", repo: "app", title: "t", prompt: "do it" } });
  });

  it("rejects replies without a marker or json", () => {
    expect(parseIntakeReply("sure").kind).toBe("invalid");
    expect(parseIntakeReply("ROUTE: nope").kind).toBe("invalid");
    expect(parseIntakeReply('ROUTE: {"pipeline":"feature"}').kind).toBe("invalid");
  });

  it("checks routes against the catalog", () => {
    const route = { pipeline: "feature", repo: "", title: "t", prompt: "p" };
    expect(checkRoute(route, pipelines, repos, "intake")).toBeNull();
    expect(checkRoute({ ...route, repo: "/src/app" }, pipelines, repos, "intake")).toBeNull();
    expect(checkRoute({ ...route, pipeline: "intake" }, pipelines, repos, "intake")).toContain("intake itself");
    expect(checkRoute({ ...route, pipeline: "nope" }, pipelines, repos, "intake")).toContain("unknown pipeline");
    expect(checkRoute({ ...route, repo: "other" }, pipelines, repos, "intake")).toContain("unknown repository");
  });

  it("lists the catalog in the prompt", () => {
    const text = intakePrompt({
      mode: "autonomous",
      request: "fix login",
      pipelines,
      repos,
      self: "intake",
      general: "general",
      origin: "/src/app",
    });
    expect(text).toContain("feature");
    expect(text).toContain("app: /src/app");
    expect(text).toContain("fix login");
    expect(text).not.toContain("- intake");
  });
});
