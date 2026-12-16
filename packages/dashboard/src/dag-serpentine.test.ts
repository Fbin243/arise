import { describe, expect, it } from "bun:test";
import { layoutDag, NODE_H, NODE_W, type DagEdgeInput, type DagLayout, type DagNodeInput, type Point } from "./dag";

const node = (id: string): DagNodeInput => ({ id, kind: "agent", stage: "work", bot: null, waits: [] });

function chain(count: number) {
  const nodes = Array.from({ length: count }, (_, index) => node(`s${index}`));
  const edges: DagEdgeInput[] = nodes.slice(1).map((entry, index) => ({ from: `s${index}`, to: entry.id, kind: "needs" }));
  return { nodes, edges };
}

function crosses(a: Point, b: Point, box: Point): boolean {
  if (a.x === b.x) {
    return a.x > box.x && a.x < box.x + NODE_W && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + NODE_H;
  }
  return a.y > box.y && a.y < box.y + NODE_H && Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + NODE_W;
}

function assertRoutes(layout: DagLayout) {
  for (const edge of layout.edges) {
    expect(edge.points.length).toBeGreaterThanOrEqual(2);
    for (const [index, point] of edge.points.entries()) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(layout.width);
      expect(point.y).toBeLessThanOrEqual(layout.height);
      const next = edge.points[index + 1];
      if (next === undefined) continue;
      expect(point.x === next.x || point.y === next.y).toBe(true);
      expect(layout.nodes.filter((entry) => crosses(point, next, entry)).map((entry) => entry.id)).toEqual([]);
    }
  }
}

describe("wrapped dependency layout", () => {
  it("reads every row left to right with bottom-to-top row returns", async () => {
    const input = chain(12);
    const out = await layoutDag(input.nodes, input.edges);
    const rows = [...new Set(out.nodes.map((entry) => entry.y))];
    expect(rows).toHaveLength(3);
    for (const y of rows) {
      const entries = out.nodes.filter((entry) => entry.y === y);
      expect(entries).toHaveLength(4);
      expect((entries[1]?.x ?? 0) - (entries[0]?.x ?? 0)).toBe(NODE_W + 112);
    }
    expect((rows[1] ?? 0) - (rows[0] ?? 0) - NODE_H).toBeGreaterThanOrEqual(160);
    const byId = new Map(out.nodes.map((entry) => [entry.id, entry]));
    const turns = out.edges.filter((edge) => byId.get(edge.from)?.y !== byId.get(edge.to)?.y);
    expect(turns).toHaveLength(2);
    for (const edge of turns) {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      expect(edge.points[0]).toEqual({ x: (from?.x ?? 0) + NODE_W / 2, y: (from?.y ?? 0) + NODE_H });
      expect(edge.points.at(-1)).toEqual({ x: (to?.x ?? 0) + NODE_W / 2, y: to?.y ?? 0 });
      expect(edge.points.length).toBeGreaterThanOrEqual(4);
      expect(from?.x).toBeGreaterThan(to?.x ?? 0);
    }
    assertRoutes(out);
  });

  it("keeps placement stable when failure, revision and timeout routes are added", async () => {
    const input = chain(14);
    const basic = await layoutDag(input.nodes, input.edges);
    const recovery: DagEdgeInput[] = [
      { from: "s13", to: "s0", kind: "fail" },
      { from: "s7", to: "s4", kind: "revise" },
      { from: "s4", to: "s4", kind: "timeout" },
      { from: "s0", to: "s13", kind: "revise" },
    ];
    const out = await layoutDag(input.nodes, [...input.edges, ...recovery]);
    expect(out.nodes).toEqual(basic.nodes);
    expect(out.edges).toHaveLength(input.edges.length + recovery.length);
    expect(out.edges.map((edge) => [edge.from, edge.to, edge.kind])).toEqual(
      [...input.edges, ...recovery].map((edge) => [edge.from, edge.to, edge.kind]),
    );
    assertRoutes(out);
  });

  it("keeps parallel branches and skipped-layer dependencies without crossing nodes", async () => {
    const input = chain(16);
    input.nodes.push(node("branch-a"), node("branch-b"));
    input.edges.push(
      { from: "s2", to: "branch-a", kind: "needs" },
      { from: "s2", to: "branch-b", kind: "needs" },
      { from: "branch-a", to: "s5", kind: "needs" },
      { from: "branch-b", to: "s5", kind: "needs" },
      { from: "s1", to: "s14", kind: "needs" },
      { from: "s8", to: "branch-a", kind: "revise" },
    );
    const out = await layoutDag(input.nodes, input.edges);
    expect(out.nodes).toHaveLength(18);
    expect(out.edges).toHaveLength(21);
    expect(out.nodes.find((entry) => entry.id === "branch-a")?.layer).toBe(3);
    expect(out.nodes.find((entry) => entry.id === "branch-b")?.layer).toBe(3);
    assertRoutes(out);
  });

  it("routes cycles, isolated nodes and parallel self-loops inside the canvas", async () => {
    const out = await layoutDag(
      [node("a"), node("b"), node("c")],
      [
        { from: "a", to: "b", kind: "needs" },
        { from: "b", to: "a", kind: "needs" },
        { from: "c", to: "c", kind: "timeout" },
        { from: "a", to: "a", kind: "revise" },
      ],
    );
    expect(out.nodes).toHaveLength(3);
    assertRoutes(out);
  });

  it("lays out a thousand-step fixture without losing routes or widening the node grid", async () => {
    const input = chain(1000);
    for (let index = 10; index < 1000; index += 10) {
      input.edges.push({ from: `s${index}`, to: `s${index - 10}`, kind: "fail" });
    }
    const out = await layoutDag(input.nodes, input.edges);
    expect(out.nodes).toHaveLength(1000);
    expect(out.edges).toHaveLength(1098);
    expect(Math.max(...out.nodes.map((entry) => entry.x + NODE_W))).toBeLessThanOrEqual(1280);
    expect(out.edges.every((edge) => edge.points.length >= 2 && edge.points.every((point) => Number.isFinite(point.x + point.y)))).toBe(
      true,
    );
    expect(new Set(out.nodes.map((entry) => entry.y)).size).toBe(250);
  }, 20_000);
});
