import type { Point } from "./dag";

export interface View {
  k: number;
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 2.5;
export const ZOOM_STEP = 1.25;

export const clampZoom = (k: number): number => Math.min(Math.max(k, MIN_ZOOM), MAX_ZOOM);

export function zoomAt(view: View, factor: number, px: number, py: number): View {
  const k = clampZoom(view.k * factor);
  const ratio = k / view.k;
  return { k, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}

export function fitView(size: { width: number; height: number }, box: { w: number; h: number }, pad = 8): View {
  const { width, height } = size;
  const { w: boxW, h: boxH } = box;
  if (width <= 0 || height <= 0 || boxW <= 0 || boxH <= 0) return { k: 1, x: 0, y: 0 };
  const byWidth = Math.min((boxW - 2 * pad) / width, 1);
  const k = clampZoom(byWidth);
  const y = height * k < boxH ? (boxH - height * k) / 2 : pad;
  return { k, x: (boxW - width * k) / 2, y };
}

export function revealView(
  view: View,
  rect: { x: number; y: number; w: number; h: number },
  box: { w: number; h: number },
  pad = 24,
): View {
  const { w: boxW, h: boxH } = box;
  const left = rect.x * view.k + view.x;
  const top = rect.y * view.k + view.y;
  const right = left + rect.w * view.k;
  const bottom = top + rect.h * view.k;
  let dx = 0;
  let dy = 0;
  if (left < pad) dx = pad - left;
  else if (right > boxW - pad) dx = boxW - pad - right;
  if (top < pad) dy = pad - top;
  else if (bottom > boxH - pad) dy = boxH - pad - bottom;
  return dx === 0 && dy === 0 ? view : { ...view, x: view.x + dx, y: view.y + dy };
}

export function pathOf(points: Point[], radius = 0): string {
  const first = points[0];
  if (first === undefined) return "";
  if (radius <= 0)
    return `M${first.x} ${first.y}${points
      .slice(1)
      .map((point) => ` L${point.x} ${point.y}`)
      .join("")}`;
  let d = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    if (prev === undefined || cur === undefined) continue;
    if (next === undefined) {
      d += ` L${cur.x} ${cur.y}`;
      continue;
    }
    const a = Math.min(radius, Math.hypot(cur.x - prev.x, cur.y - prev.y) / 2);
    const b = Math.min(radius, Math.hypot(next.x - cur.x, next.y - cur.y) / 2);
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y) || 1;
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y) || 1;
    const sx = cur.x - ((cur.x - prev.x) / inLen) * a;
    const sy = cur.y - ((cur.y - prev.y) / inLen) * a;
    const ex = cur.x + ((next.x - cur.x) / outLen) * b;
    const ey = cur.y + ((next.y - cur.y) / outLen) * b;
    d += ` L${sx} ${sy} Q${cur.x} ${cur.y} ${ex} ${ey}`;
  }
  return d;
}
