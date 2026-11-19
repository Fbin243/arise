import { describe, expect, it } from "bun:test";
import { fitTargets, layoutDag, NODE_H, NODE_W, type DagNodeInput } from "./dag";

const node = (id: string): DagNodeInput => ({ id, kind: "agent", stage: id, bot: null, waits: [] });

describe("layoutDag", () => {
  it("returns an empty layout for no nodes", () => {
    const out = layoutDag([], []);
    expect(out.nodes).toEqual([]);
    expect(out.edges).toEqual([]);
  });

  it("places a chain in successive layers", () => {
    const out = layoutDag(
      [node("a"), node("b"), node("c")],
      [
        { from: "a", to: "b", kind: "needs" },
        { from: "b", to: "c", kind: "needs" },
      ],
    );
    expect(out.nodes.map((n) => n.layer)).toEqual([0, 1, 2]);
    expect(out.nodes[1]?.x).toBeGreaterThan((out.nodes[0]?.x ?? 0) + NODE_W);
    expect(out.edges.every((e) => !e.back)).toBe(true);
    expect(out.width).toBeGreaterThan(3 * NODE_W);
  });

  it("stacks parallel steps in the same layer", () => {
    const out = layoutDag(
      [node("a"), node("b"), node("c"), node("d")],
      [
        { from: "a", to: "b", kind: "needs" },
        { from: "a", to: "c", kind: "needs" },
        { from: "b", to: "d", kind: "needs" },
        { from: "c", to: "d", kind: "needs" },
      ],
    );
    const b = out.nodes.find((n) => n.id === "b");
    const c = out.nodes.find((n) => n.id === "c");
    expect(b?.layer).toBe(1);
    expect(c?.layer).toBe(1);
    expect(Math.abs((c?.y ?? 0) - (b?.y ?? 0))).toBeGreaterThanOrEqual(NODE_H);
    expect(out.nodes.find((n) => n.id === "d")?.layer).toBe(2);
  });

  it("routes loop edges as back edges without changing layers", () => {
    const out = layoutDag(
      [node("a"), node("b")],
      [
        { from: "a", to: "b", kind: "needs" },
        { from: "b", to: "a", kind: "fail" },
      ],
    );
    expect(out.nodes.map((n) => n.layer)).toEqual([0, 1]);
    const loop = out.edges.find((e) => e.kind === "fail");
    expect(loop?.back).toBe(true);
  });

  it("drops edges that point at unknown nodes and survives needs cycles", () => {
    const out = layoutDag(
      [node("a"), node("b")],
      [
        { from: "a", to: "zzz", kind: "needs" },
        { from: "a", to: "b", kind: "needs" },
        { from: "b", to: "a", kind: "needs" },
      ],
    );
    expect(out.edges).toHaveLength(2);
    expect(out.nodes).toHaveLength(2);
  });

  it("draws a loop on a step that points back at itself", () => {
    const out = layoutDag([node("a")], [{ from: "a", to: "a", kind: "timeout" }]);
    expect(out.edges).toHaveLength(1);
    expect(out.edges[0]?.back).toBe(true);
    expect(Number.isNaN(out.nodes[0]?.x)).toBe(false);
    expect(out.height).toBeGreaterThan(NODE_H);
  });
});

describe("fitTargets", () => {
  const chain = (n: number) => {
    const ids = Array.from({ length: n }, (_, i) => `s${i}`);
    return layoutDag(
      ids.map(node),
      ids.slice(1).map((id, i) => ({ from: `s${i}`, to: id, kind: "needs" as const })),
    );
  };

  it("fits the whole graph when it is narrow", () => {
    expect(fitTargets(chain(3), null)).toBeUndefined();
  });

  it("fits the first steps of a wide graph", () => {
    expect(fitTargets(chain(12), null)?.map((n) => n.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
  });

  it("fits the steps around the focused step", () => {
    expect(fitTargets(chain(12), "s8")?.map((n) => n.id)).toEqual(["s6", "s7", "s8", "s9", "s10"]);
  });
});
