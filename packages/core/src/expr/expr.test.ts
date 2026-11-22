import { describe, expect, it } from "bun:test";
import { EXPR_MAX_LENGTH, ExprError, exprProblem, parseExpr } from "./expr.js";

const ctx = {
  event: { priority: "urgent", tags: ["vip", "eu"], n: 3, nested: { ok: true } },
  labels: { env: "prod" },
  quest: { loops: 2 },
  steps: { build: { state: "succeeded", outputs: { approved: false } } },
  facts: {},
};

describe("Expr", () => {
  it("evaluates the allowed subset against a context", () => {
    expect(parseExpr("event.priority == 'urgent' && 'vip' in event.tags").evaluate(ctx)).toBe(true);
    expect(parseExpr("labels.env != 'prod' || event.n >= 3").evaluate(ctx)).toBe(true);
    expect(parseExpr("!(event.n < 2) && event.n <= 3 && event.n > 1").evaluate(ctx)).toBe(true);
    expect(parseExpr("event.priority in ['urgent', 'high']").evaluate(ctx)).toBe(true);
    expect(parseExpr("has(event.nested.ok) && !has(event.missing)").evaluate(ctx)).toBe(true);
    expect(parseExpr("steps.build.outputs.approved == false").evaluate(ctx)).toBe(true);
    expect(parseExpr("event.tags[0] == 'vip'").evaluate(ctx)).toBe(true);
    expect(parseExpr("event.nested.ok").evaluate(ctx)).toBe(true);
  });

  it("rejects everything outside the allow-list with a reason", () => {
    const rejected: Array<[string, string]> = [
      ["size(event.tags) > 1", "only has("],
      ["event.tags.exists(t, t == 'vip')", "method call"],
      ["event.n + 1 == 4", "arithmetic"],
      ["event.priority + 'x' == 'urgentx'", "arithmetic"],
      ["event.n > 1 ? true : false", "ternary"],
      ["event.priority.startsWith('u')", "method call"],
      ["event.tags.map(t, t)", "method call"],
      ["process.env == 'x'", "unknown variable"],
      ["event.n == {'a': 1}", "map literal"],
      ["'vip' in [event.priority]", "literals"],
      ["event.tags[event.n] == 'x'", "literal"],
      ["true && 5", "bare literal"],
      ["[1, 2]", "list literal"],
      ["has(event)", "only has("],
      ["event.n == 2 == true", "not allowed"],
    ];
    for (const [source, reason] of rejected) {
      expect(exprProblem(source)).toContain(reason);
    }
  });

  it("reads a hyphenated id through brackets and points dotted attempts at that form", () => {
    const hyphenated = { steps: { "approve-reply": { state: "succeeded", outputs: { "next-step": "a" } } } };
    expect(parseExpr('steps["approve-reply"].state == "succeeded"').evaluate(hyphenated)).toBe(true);
    expect(parseExpr('steps["approve-reply"].outputs["next-step"] == "a"').evaluate(hyphenated)).toBe(true);
    expect(parseExpr('steps["approve-reply"].state != "skipped"').evaluate(hyphenated)).toBe(true);
    expect(exprProblem("steps.approve-reply.state == 'succeeded'")).toContain('steps["approve-reply"].state');
    expect(exprProblem("steps.a-b-c.outputs.next-step == 'x'")).toContain('steps["a-b-c"].outputs["next-step"]');
    expect(exprProblem("event.n - 1 == 2")).not.toContain("brackets");
    expect(exprProblem("event.n - 1 == 2")).toContain("arithmetic (-)");
    expect(exprProblem("steps.a - 1 == 2")).not.toContain("brackets");
    expect(exprProblem("steps.approve-reply.state == 'x'")).toContain("arithmetic (-)");
    try {
      parseExpr("steps.approve-reply.state == 'x'");
    } catch (error) {
      expect((error as ExprError).offset).toBe(0);
    }
  });

  it("rejects syntax errors, empty, oversized and over-deep expressions", () => {
    expect(exprProblem("event.n ==")).toBeDefined();
    expect(exprProblem("   ")).toContain("empty");
    expect(exprProblem(`event.n == '${"x".repeat(EXPR_MAX_LENGTH)}'`)).toContain("limited");
    const deep = `${"!(".repeat(20)}event.ok${")".repeat(20)}`;
    expect(exprProblem(deep)).toContain("deeper");
    const wide = `event.a in [${Array.from({ length: 70 }, (_, i) => String(i)).join(",")}]`;
    expect(exprProblem(wide)).toContain("nodes");
  });

  it("reports an error for a runtime miss or a non-boolean result and carries the offset", () => {
    expect(() => parseExpr("event.absent == 1").evaluate(ctx)).toThrow(ExprError);
    expect(() => parseExpr("event.priority").evaluate(ctx)).toThrow("true or false");
    try {
      parseExpr("event.n + 1 == 4");
    } catch (error) {
      expect((error as ExprError).offset).toBeGreaterThanOrEqual(0);
    }
  });
});
