export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 2.5;
const ZOOM_FACTOR = 1.2;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom * 100) / 100));
}

export function stepZoom(zoom: number, direction: 1 | -1): number {
  return clampZoom(direction === 1 ? zoom * ZOOM_FACTOR : zoom / ZOOM_FACTOR);
}

export function fitZoom(available: number, content: number): number {
  if (available <= 0 || content <= 0) return 1;
  return clampZoom(Math.min(1, available / content));
}

export function percent(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
