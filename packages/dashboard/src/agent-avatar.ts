import { BIRDS } from "./avatar-birds";
import { CRITTERS } from "./avatar-critters";
import { GRAZERS } from "./avatar-grazers";
import { PREDATORS } from "./avatar-predators";
import type { Animal } from "./avatar-shapes";
import { asString, isRecord } from "./json";

export const ANIMALS: readonly Animal[] = [...PREDATORS, ...GRAZERS, ...BIRDS, ...CRITTERS];

export interface Palette {
  name: string;
  color: string;
}

export const PALETTES: readonly Palette[] = [
  { name: "monarch", color: "#a78bfa" },
  { name: "system", color: "#5cc8f5" },
  { name: "igris", color: "#f87171" },
  { name: "gate", color: "#fbbf24" },
  { name: "mana", color: "#34d399" },
  { name: "arise", color: "#e879f9" },
  { name: "frost", color: "#60a5fa" },
  { name: "beru", color: "#2dd4bf" },
  { name: "ember", color: "#fb923c" },
  { name: "silver", color: "#cbd5e1" },
];

export interface AvatarSpec {
  animal: Animal;
  palette: Palette;
}

export function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export interface StoredAvatar {
  animal: string;
  color: string;
}

export function storedAvatar(value: unknown): StoredAvatar | null {
  if (!isRecord(value)) return null;
  const animal = asString(value["animal"]);
  const color = asString(value["color"]);
  return animal === "" && color === "" ? null : { animal, color };
}

function pick<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];
  if (item === undefined) throw new Error("avatar catalogue is empty");
  return item;
}

export function avatarOf(id: string, stored: StoredAvatar | null = null): AvatarSpec {
  const hash = hashOf(id);
  const animal = ANIMALS.find((item) => item.name === stored?.animal) ?? pick(ANIMALS, hash);
  const palette = PALETTES.find((item) => item.name === stored?.color) ?? pick(PALETTES, Math.floor(hash / ANIMALS.length));
  return { animal, palette };
}

export function randomAvatar(random: () => number = Math.random): StoredAvatar {
  const animal = pick(ANIMALS, Math.floor(random() * ANIMALS.length));
  const palette = pick(PALETTES, Math.floor(random() * PALETTES.length));
  return { animal: animal.name, color: palette.name };
}

const channels = (hex: string) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));

export function mixColor(from: string, to: string, amount: number): string {
  const target = channels(to);
  return `#${channels(from).map((value, index) => Math.round(value + ((target[index] ?? value) - value) * amount).toString(16).padStart(2, "0")).join("")}`;
}

export function subpaths(d: string): string[] {
  return d.split(/(?=M)/).filter((part) => part.length > 0);
}
