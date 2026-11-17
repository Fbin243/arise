import { describe, expect, it } from "bun:test";
import { ApiError, errorFrom, problemsOf, repoQuery, scopeQuery } from "./api";

describe("api helpers", () => {
  it("builds scope queries", () => {
    expect(scopeQuery({ scope: "user", repo: null })).toBe("?scope=user");
    expect(scopeQuery({ scope: "project", repo: "r1" })).toBe("?scope=project&repo=r1");
    expect(scopeQuery({ scope: "user", repo: "r1" })).toBe("?scope=user&repo=r1");
    expect(scopeQuery({ scope: "project", repo: null })).toBe("?scope=user");
  });

  it("builds repo queries", () => {
    expect(repoQuery(null)).toBe("");
    expect(repoQuery("a b")).toBe("?repo=a%20b");
  });

  it("narrows error bodies", () => {
    const err = errorFrom(422, { error: "validation failed", problems: ["a", 3, "b"] });
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.problems).toEqual(["a", "b"]);
    expect(errorFrom(500, null).message).toBe("HTTP 500");
    expect(errorFrom(400, "text").problems).toEqual([]);
  });

  it("lists problems from any error", () => {
    expect(problemsOf(errorFrom(422, { error: "x", problems: ["p"] }))).toEqual(["p"]);
    expect(problemsOf(errorFrom(404, { error: "missing" }))).toEqual(["missing"]);
    expect(problemsOf(new Error("boom"))).toEqual(["boom"]);
    expect(problemsOf("weird")).toEqual(["unknown error"]);
  });
});
