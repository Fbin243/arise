import { describe, expect, it } from "bun:test";
import { ApiError } from "@arise/client";
import { problemsOf, repoQuery, scopeQuery } from "./api";

describe("api helpers", () => {
  it("builds scope queries", () => {
    expect(scopeQuery({ scope: "user", repo: null })).toEqual({ scope: "user" });
    expect(scopeQuery({ scope: "project", repo: "r1" })).toEqual({ scope: "project", repo: "r1" });
    expect(scopeQuery({ scope: "user", repo: "r1" })).toEqual({ scope: "user", repo: "r1" });
    expect(scopeQuery({ scope: "project", repo: null })).toEqual({ scope: "user" });
  });

  it("builds repo queries", () => {
    expect(repoQuery(null)).toEqual({});
    expect(repoQuery("a b")).toEqual({ repo: "a b" });
  });

  it("lists problems from any error", () => {
    expect(problemsOf(new ApiError("x", 422, ["p"]))).toEqual(["p"]);
    expect(problemsOf(new ApiError("missing", 404))).toEqual(["missing"]);
    expect(problemsOf(new Error("boom"))).toEqual(["boom"]);
    expect(problemsOf("weird")).toEqual(["unknown error"]);
  });
});
