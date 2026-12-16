import { expect, it } from "bun:test";
import { layoutDag, NODE_H, NODE_W, type DagEdgeInput, type Point } from "./dag";

const recoveries: [number, number, DagEdgeInput["kind"]][] = [
  [1, 0, "revise"],
  [2, 0, "fail"],
  [4, 3, "revise"],
  [5, 5, "revise"],
  [7, 6, "revise"],
  [8, 8, "revise"],
  [9, 8, "fail"],
  [9, 9, "revise"],
  [10, 8, "fail"],
  [10, 9, "revise"],
  [11, 9, "revise"],
  [12, 8, "revise"],
  [14, 13, "fail"],
  [15, 13, "revise"],
  [16, 8, "fail"],
  [17, 8, "fail"],
  [17, 8, "timeout"],
  [18, 8, "revise"],
  [19, 8, "fail"],
  [20, 8, "fail"],
  [20, 20, "revise"],
  [21, 8, "revise"],
  [22, 8, "fail"],
  [22, 20, "timeout"],
  [24, 23, "revise"],
  [25, 23, "revise"],
  [26, 23, "fail"],
  [27, 27, "revise"],
  [28, 27, "fail"],
  [28, 27, "timeout"],
  [30, 27, "fail"],
  [30, 27, "timeout"],
  [31, 27, "fail"],
  [31, 27, "timeout"],
  [32, 27, "revise"],
];

function overlap(a: Point, b: Point, c: Point, d: Point): boolean {
  if (a.x === b.x && c.x === d.x)
    return a.x === c.x && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) < Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
  if (a.y === b.y && c.y === d.y)
    return a.y === c.y && Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) < Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
  return false;
}

it("routes a 34-step approval and recovery topology without shared segments or node collisions", async () => {
  const nodes = Array.from({ length: 34 }, (_, i) => ({ id: `step-${i}`, kind: "agent", stage: "work", bot: null, waits: [] }));
  const dependencies = nodes.slice(1).flatMap((node, i): DagEdgeInput[] => {
    let parents = [i];
    if (i === 29 || i === 30) parents = [27];
    if (i === 31) parents = [27, 29, 30, 31];
    return parents.map((parent) => ({ from: `step-${parent}`, to: node.id, kind: "needs" }));
  });
  const edges = nodes.flatMap((entry) => [
    ...dependencies.filter((edge) => edge.to === entry.id),
    ...recoveries
      .filter(([from]) => `step-${from}` === entry.id)
      .map(([from, to, kind]) => ({ from: `step-${from}`, to: `step-${to}`, kind })),
  ]);
  const layout = await layoutDag(nodes, edges);
  expect(layout.edges).toHaveLength(71);
  for (const [from, to] of [
    [7, 6],
    [9, 8],
    [10, 9],
  ]) {
    const recovery = layout.edges.find((edge) => edge.from === `step-${from}` && edge.to === `step-${to}`);
    expect(recovery?.points).toHaveLength(2);
  }
  const segments: { a: Point; b: Point }[] = [];
  for (const edge of layout.edges) {
    expect(edge.points.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1];
      const b = edge.points[i];
      if (a === undefined || b === undefined) continue;
      expect(Math.min(a.x, b.x, a.y, b.y)).toBeGreaterThanOrEqual(0);
      expect(Math.max(a.x, b.x)).toBeLessThanOrEqual(layout.width);
      expect(Math.max(a.y, b.y)).toBeLessThanOrEqual(layout.height);
      expect(a.x === b.x || a.y === b.y).toBe(true);
      expect(segments.some(({ a: c, b: d }) => overlap(a, b, c, d))).toBe(false);
      for (const node of layout.nodes) {
        const vertical =
          a.x === b.x && a.x > node.x && a.x < node.x + NODE_W && Math.max(a.y, b.y) > node.y && Math.min(a.y, b.y) < node.y + NODE_H;
        const horizontal =
          a.y === b.y && a.y > node.y && a.y < node.y + NODE_H && Math.max(a.x, b.x) > node.x && Math.min(a.x, b.x) < node.x + NODE_W;
        expect(vertical || horizontal).toBe(false);
      }
      segments.push({ a, b });
    }
  }
}, 20_000);
