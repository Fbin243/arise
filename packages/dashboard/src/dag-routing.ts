import type { Point } from "./dag";
import type { FoldGeometry, FoldPosition } from "./dag-fold";

function port(at: FoldPosition, geometry: FoldGeometry, down: boolean): Point[] {
  const { node, row } = at;
  const { width, height } = geometry.size;
  const gutter = down ? row.bottom + 24 : row.top - 24;
  if (!(down ? at.below : at.above)) {
    const x = node.x + width / 2;
    return [{ x, y: node.y + (down ? height : 0) }, { x, y: gutter }];
  }
  const x = node.x + width;
  const y = node.y + height / 2;
  return [{ x, y }, { x: x + 16, y }, { x: x + 16, y: gutter }];
}

function compact(points: Point[]): Point[] {
  return points.filter((point, index) => {
    const previous = points[index - 1];
    if (previous?.x === point.x && previous.y === point.y) return false;
    const next = points[index + 1];
    if (previous === undefined || next === undefined) return true;
    return !(previous.x === point.x && point.x === next.x) && !(previous.y === point.y && point.y === next.y);
  });
}

export function routeFold(from: FoldPosition, to: FoldPosition, geometry: FoldGeometry, index: number): Point[] {
  const start = port(from, geometry, true);
  const end = port(to, geometry, false).reverse();
  const a = start.at(-1);
  const b = end[0];
  if (a === undefined || b === undefined) return [];
  if (to.row.index === from.row.index + 1) {
    const y = (a.y + b.y) / 2;
    return compact([...start, { x: a.x, y }, { x: b.x, y }, ...end]);
  }
  const outside = geometry.width + 80 + (index % 4) * 8;
  return compact([...start, { x: outside, y: a.y }, { x: outside, y: b.y }, ...end]);
}
