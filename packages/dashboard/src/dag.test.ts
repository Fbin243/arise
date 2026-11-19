import { describe, expect, it } from "bun:test";
import { layoutDag, NODE_H, NODE_W, type DagNodeInput } from "./dag";

const node = (id: string): DagNodeInput => ({ id, kind: "agent", stage: id, bot: null, waits: [] });

describe("layoutDag", () => {
  it("returns an empty layout for no nodes", async () => {
    const out = await layoutDag([], []);
    expect(out.nodes).toEqual([]);
    expect(out.edges).toEqual([]);
  });

  it("places a chain in successive layers", async () => {
    const out = await layoutDag(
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

  it("stacks parallel steps in the same layer", async () => {
    const out = await layoutDag(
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

  it("routes loop edges as back edges without changing layers", async () => {
    const out = await layoutDag(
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

  it("drops edges that point at unknown nodes and survives needs cycles", async () => {
    const out = await layoutDag(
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

  it("draws a loop on a step that points back at itself", async () => {
    const out = await layoutDag([node("a")], [{ from: "a", to: "a", kind: "timeout" }]);
    expect(out.edges).toHaveLength(1);
    expect(out.edges[0]?.back).toBe(true);
    expect(Number.isNaN(out.nodes[0]?.x)).toBe(false);
    expect(out.height).toBeGreaterThan(NODE_H);
  });
});

describe("wrapping", () => {
  const chain = (n: number) => {
    const ids = Array.from({ length: n }, (_, i) => `s${i}`);
    return layoutDag(
      ids.map(node),
      ids.slice(1).map((id, i) => ({ from: `s${i}`, to: id, kind: "needs" as const })),
    );
  };

  it("keeps a short chain on one row", async () => {
    const out = await chain(3);
    expect(new Set(out.nodes.map((n) => n.y)).size).toBe(1);
    expect(out.edges.every((e) => e.points.length >= 2)).toBe(true);
  });

  it("wraps a long chain onto several rows", async () => {
    const out = await chain(14);
    expect(out.width / out.height).toBeLessThan(6);
    expect(new Set(out.nodes.map((n) => n.y)).size).toBeGreaterThan(1);
    expect(out.edges.every((e) => e.points.length >= 2)).toBe(true);
    expect(out.edges.every((e) => !e.back)).toBe(true);
  });
});

describe("edge routing", () => {
  it("gives every edge, loops included, a routed polyline", async () => {
    const out = await layoutDag(
      [node("a"), node("b"), node("c")],
      [
        { from: "a", to: "b", kind: "needs" },
        { from: "b", to: "c", kind: "needs" },
        { from: "c", to: "a", kind: "fail" },
        { from: "c", to: "b", kind: "changes" },
      ],
    );
    expect(out.edges).toHaveLength(4);
    for (const e of out.edges) {
      expect(e.points.length).toBeGreaterThanOrEqual(2);
      expect(e.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    }
    expect(new Set(out.edges.map((e) => e.id)).size).toBe(4);
  });
});
