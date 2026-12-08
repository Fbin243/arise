export interface Stroke {
  d: string;
  w: number;
}

export interface Animal {
  name: string;
  body: string;
  tone: string;
  shade: string;
  lines: readonly Stroke[];
  holes: string;
}

export interface AnimalDraft {
  body: string;
  tone?: string;
  shade?: string;
  lines?: readonly Stroke[];
  holes: string;
}

export type MirrorX = (dx: number) => number;

export const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
export const oval = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
export const mirror = (draw: (x: MirrorX) => string) => draw((dx) => 32 - dx) + draw((dx) => 32 + dx);
export const stroke = (d: string, w: number): Stroke => ({ d, w });

export const animal = (name: string, draft: AnimalDraft): Animal => ({
  name,
  body: draft.body,
  tone: draft.tone ?? "",
  shade: draft.shade ?? "",
  lines: draft.lines ?? [],
  holes: draft.holes,
});
