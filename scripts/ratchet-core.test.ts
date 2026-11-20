import { describe, expect, it } from "bun:test";
import { type Baseline, type MetricDef, buildBaseline, compare, countsOf, describeZeroAt, zeroRequired } from "./ratchet-core.js";

const v = (pkg: string, line = 1) => ({ pkg, file: `packages/${pkg}/src/a.ts`, line });
const defs: MetricDef[] = [{ id: "m", description: "metric", zeroAt: { core: "P3", "*": "P8" } }];
const baseline = (counts: Record<string, number>): Baseline => ({
  metrics: { m: { description: "metric", zeroAt: defs[0]?.zeroAt ?? "P8", counts } },
});

describe("zeroRequired", () => {
  it("compares phases in plan order and honours per package targets", () => {
    expect(zeroRequired("Q", "P3", "core")).toBe(false);
    expect(zeroRequired("P2", "Q", "core")).toBe(true);
    expect(zeroRequired("P3", { core: "P3", "*": "P8" }, "core")).toBe(true);
    expect(zeroRequired("P3", { core: "P3", "*": "P8" }, "server")).toBe(false);
    expect(zeroRequired("P8", { core: "P3", "*": "P8" }, "server")).toBe(true);
    expect(zeroRequired("P8", { core: "P3" }, "server")).toBe(false);
  });

  it("describes targets", () => {
    expect(describeZeroAt("P4")).toBe("P4");
    expect(describeZeroAt({ core: "P3", "*": "P8" })).toBe("core P3, P8");
  });
});

describe("compare", () => {
  it("fails on an increase", () => {
    const found = compare(defs, baseline({ core: 1 }), { m: [v("core"), v("core", 2)] }, "Q");
    expect(found).toEqual([{ kind: "increase", metric: "m", pkg: "core", message: "1 -> 2" }]);
  });

  it("fails on a package that was not in the baseline", () => {
    const found = compare(defs, baseline({}), { m: [v("sdk")] }, "Q");
    expect(found.map((f) => f.kind)).toEqual(["increase"]);
  });

  it("hints on a decrease", () => {
    const found = compare(defs, baseline({ core: 3 }), { m: [v("core")] }, "Q");
    expect(found.map((f) => f.kind)).toEqual(["decrease"]);
  });

  it("requires zero once the phase is reached", () => {
    const found = compare(defs, baseline({ core: 1 }), { m: [] }, "P3");
    expect(found.map((f) => f.kind)).toEqual(["must-be-zero"]);
    expect(compare(defs, baseline({ core: 0 }), { m: [] }, "P3")).toEqual([]);
  });

  it("flags metrics missing from the baseline", () => {
    expect(compare(defs, { metrics: {} }, {}, "Q").map((f) => f.kind)).toEqual(["unknown"]);
  });

  it("is quiet when nothing changed", () => {
    expect(compare(defs, baseline({ core: 1 }), { m: [v("core")] }, "Q")).toEqual([]);
  });
});

describe("baseline", () => {
  it("counts per package in a stable order", () => {
    expect(countsOf([v("server"), v("core"), v("core")])).toEqual({ core: 2, server: 1 });
    expect(Object.keys(countsOf([v("server"), v("core")]))).toEqual(["core", "server"]);
  });

  it("is rebuilt from measurements", () => {
    expect(buildBaseline(defs, { m: [v("core")] }).metrics.m?.counts).toEqual({ core: 1 });
  });
});
