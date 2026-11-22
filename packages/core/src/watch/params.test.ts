import { describe, expect, it } from "bun:test";
import { cronJob } from "../__tests__/automation.js";
import { cadenceOf, isTemplate, paramEnv, resolveEvery, resolveParams, templateProblems, ttlOf } from "./params.js";

function job(fields: Record<string, unknown>) {
  const { id, run, ...rest } = fields;
  return cronJob(String(id), "script", { run: run ?? "x.sh" }, rest);
}

describe("watch params", () => {
  const def = job({
    id: "w",
    params: [{ name: "ns", required: true }, { name: "level", default: "ERROR" }, { name: "opt" }],
  });

  it("applies defaults, requires params and rejects unknown ones", () => {
    expect(resolveParams(def, { ns: "a" })).toEqual({ ok: true, params: { ns: "a", level: "ERROR" } });
    expect(resolveParams(def, {}).ok).toBe(false);
    const bad = resolveParams(def, { ns: "a", nope: "x" });
    expect(bad.ok ? "" : bad.error).toContain("unknown parameter nope");
  });

  it("validates durations and maps params to env", () => {
    expect(resolveEvery("30s")).toEqual({ ok: true, ms: 30_000 });
    expect(resolveEvery("2s").ok).toBe(false);
    expect(resolveEvery("soon").ok).toBe(false);
    expect(paramEnv({ ns: "a", level: "E" })).toEqual({ ARISE_PARAM_NS: "a", ARISE_PARAM_LEVEL: "E" });
  });

  it("flags background entries that miss required params", () => {
    const w = job({ id: "w", params: [{ name: "ns", required: true }], instances: [{ params: {} }] });
    expect(templateProblems(w).join()).toContain("instances[0]");
  });
});

describe("watch template helpers", () => {
  it("tells templates apart and reads cadence and lifetime", () => {
    const plain = job({ id: "p" });
    const template = job({ id: "t", params: [{ name: "ns" }] });
    expect(isTemplate(plain)).toBe(false);
    expect(isTemplate(template)).toBe(true);
    expect(cadenceOf(template)).toBe("1m");
    expect(cadenceOf(job({ id: "e", schedule: "every 5m" }))).toBe("5m");
    expect(ttlOf(template)).toBe(120);
    expect(ttlOf(job({ id: "e", expires: "9m" }))).toBe(9);
  });
});
