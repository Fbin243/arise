import type { Tab } from "./router";

export type ActionGroup = "Navigate" | "Lists" | "Interface";

interface ActionDef {
  id: string;
  label: string;
  group: ActionGroup;
  keys: readonly string[];
  tab: Tab | null;
  global?: boolean;
  repeat?: boolean;
}

const defs = [
  { id: "go.quests", label: "Go to Quests", group: "Navigate", keys: ["g q"], tab: "quests" },
  { id: "go.chat", label: "Open Arise chat", group: "Interface", keys: ["g h"], tab: null },
  { id: "go.pipelines", label: "Go to Pipelines", group: "Navigate", keys: ["g p"], tab: "pipelines" },
  { id: "go.agents", label: "Go to Agents", group: "Navigate", keys: ["g b"], tab: "agents" },
  { id: "go.skills", label: "Go to Skills", group: "Navigate", keys: ["g s"], tab: "skills" },
  { id: "go.triggers", label: "Go to Triggers", group: "Navigate", keys: ["g t"], tab: "triggers" },
  { id: "go.guardrails", label: "Go to Guardrails", group: "Navigate", keys: ["g d"], tab: "guardrails" },
  { id: "go.mcps", label: "Go to MCP", group: "Navigate", keys: ["g m"], tab: "mcps" },
  { id: "go.extensions", label: "Go to Extensions", group: "Navigate", keys: ["g x"], tab: "extensions" },
  { id: "go.cron", label: "Go to Cron", group: "Navigate", keys: ["g j"], tab: "cron" },
  { id: "go.webhooks", label: "Go to Webhooks", group: "Navigate", keys: ["g w"], tab: "webhooks" },
  { id: "go.channels", label: "Go to Channels", group: "Navigate", keys: ["g n"], tab: "channels" },
  { id: "go.routes", label: "Go to Routes", group: "Navigate", keys: ["g r"], tab: "routes" },
  { id: "go.analytics", label: "Go to Analytics", group: "Navigate", keys: ["g a"], tab: "analytics" },
  { id: "go.logs", label: "Go to Logs", group: "Navigate", keys: ["g l"], tab: "logs" },
  { id: "go.config", label: "Go to Config", group: "Navigate", keys: ["g c"], tab: "config" },
  { id: "go.keys", label: "Go to Keys", group: "Navigate", keys: ["g k"], tab: "keys" },
  { id: "go.settings", label: "Go to Preferences", group: "Navigate", keys: ["g o"], tab: "settings" },
  { id: "palette", label: "Open command palette", group: "Interface", keys: ["ctrl+k", "meta+k"], tab: null, global: true },
  { id: "page.find", label: "Find in page", group: "Interface", keys: ["ctrl+f", "meta+f"], tab: null, global: true },
  { id: "models", label: "Open models and providers", group: "Interface", keys: ["m"], tab: null },
  { id: "search", label: "Focus search", group: "Lists", keys: ["/"], tab: null },
  { id: "list.next", label: "Next item", group: "Lists", keys: ["j"], tab: null, repeat: true },
  { id: "list.prev", label: "Previous item", group: "Lists", keys: ["k"], tab: null, repeat: true },
  { id: "list.open", label: "Open item", group: "Lists", keys: ["o"], tab: null },
  { id: "page.next", label: "Next page", group: "Lists", keys: ["shift+ArrowRight"], tab: null, repeat: true },
  { id: "page.prev", label: "Previous page", group: "Lists", keys: ["shift+ArrowLeft"], tab: null, repeat: true },
  { id: "history.back", label: "Previous page visited", group: "Navigate", keys: ["shift+h", "ctrl+o"], tab: null, repeat: true },
  { id: "history.forward", label: "Next page visited", group: "Navigate", keys: ["shift+l", "ctrl+i"], tab: null, repeat: true },
  { id: "preview", label: "Toggle preview on navigate", group: "Lists", keys: ["p"], tab: null },
  { id: "delete", label: "Delete focused item or open entry", group: "Lists", keys: ["meta+Backspace"], tab: null },
  { id: "back", label: "Back to list", group: "Lists", keys: ["u"], tab: null },
  { id: "focusPrompt", label: "Focus quest prompt", group: "Interface", keys: ["n"], tab: null },
  { id: "help", label: "Show keymap", group: "Interface", keys: ["?"], tab: null },
  { id: "focusSidebar", label: "Switch between sidebar and page", group: "Interface", keys: ["ctrl+b"], tab: null },
  { id: "scroll.down", label: "Scroll page down", group: "Lists", keys: ["ctrl+d"], tab: null, repeat: true },
  { id: "scroll.up", label: "Scroll page up", group: "Lists", keys: ["ctrl+u"], tab: null, repeat: true },
  { id: "hints", label: "Press a button by letter", group: "Lists", keys: ["f"], tab: null },
  { id: "sidebar.enter", label: "Open item or enter page", group: "Interface", keys: ["l"], tab: null, repeat: true },
  { id: "sidebar.leave", label: "Back to list or sidebar", group: "Interface", keys: ["h"], tab: null, repeat: true },
  { id: "toggleSidebar", label: "Toggle sidebar", group: "Interface", keys: ["["], tab: null },
  { id: "close", label: "Close drawer or dialog", group: "Interface", keys: ["Escape"], tab: null },
] as const satisfies readonly ActionDef[];

export type ActionId = (typeof defs)[number]["id"];

export interface KeymapAction {
  id: ActionId;
  label: string;
  group: ActionGroup;
  keys: readonly string[];
  tab: Tab | null;
  global?: boolean;
  repeat?: boolean;
}

export const ACTIONS: readonly KeymapAction[] = defs;
export const ACTION_IDS: readonly ActionId[] = defs.map((d) => d.id);
export const ACTION_GROUPS: readonly ActionGroup[] = ["Navigate", "Lists", "Interface"];

export type Keymap = Record<ActionId, readonly string[]>;
export type KeymapOverrides = Partial<Record<ActionId, readonly string[]>>;

export const MAX_SEQUENCE = 3;
export const SEQUENCE_TIMEOUT_MS = 2000;

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Dead", "Unidentified", "Process"]);
const PREFIXES = ["ctrl+", "alt+", "meta+", "shift+"] as const;

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export function isActionId(value: string): value is ActionId {
  return ACTION_IDS.some((id) => id === value);
}

export function actionOf(id: ActionId): KeymapAction {
  return ACTIONS.find((a) => a.id === id) ?? defs[0];
}

function isLetter(key: string): boolean {
  return key.length === 1 && key.toLowerCase() !== key.toUpperCase();
}

function keyName(key: string): string {
  if (key === " ") return "Space";
  return isLetter(key) ? key.toLowerCase() : key;
}

export function chordOf(event: KeyLike): string | null {
  if (MODIFIER_KEYS.has(event.key) || event.key === "") return null;
  const named = event.key.length > 1 || event.key === " ";
  const key = keyName(event.key);
  const useShift = event.shiftKey && (named || isLetter(event.key));
  const mods = [event.ctrlKey ? "ctrl+" : "", event.altKey ? "alt+" : "", event.metaKey ? "meta+" : "", useShift ? "shift+" : ""];
  return `${mods.join("")}${key}`;
}

function splitChord(chord: string): { mods: string[]; key: string } {
  let rest = chord;
  const mods: string[] = [];
  for (const prefix of PREFIXES) {
    if (rest.startsWith(prefix) && rest.length > prefix.length) {
      mods.push(prefix);
      rest = rest.slice(prefix.length);
    }
  }
  return { mods, key: rest };
}

export function isValidChord(chord: string): boolean {
  const { mods, key } = splitChord(chord);
  if (key === "" || key === " " || MODIFIER_KEYS.has(key)) return false;
  const named = key.length > 1;
  if (named && !/^[A-Z][A-Za-z0-9]*$/.test(key)) return false;
  if (!named && isLetter(key) && key !== key.toLowerCase()) return false;
  const canonical = `${PREFIXES.filter((p) => mods.includes(p)).join("")}${key}`;
  if (canonical !== chord) return false;
  return !mods.includes("shift+") || named || isLetter(key);
}

export function isValidSequence(sequence: string): boolean {
  const chords = sequence.split(" ");
  return chords.length >= 1 && chords.length <= MAX_SEQUENCE && chords.every(isValidChord);
}

export function sequenceOf(key: string): string[] {
  return key.split(" ");
}

export function defaultKeymap(): Keymap {
  return Object.fromEntries(ACTIONS.map((a) => [a.id, a.keys])) as Keymap;
}

export function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

export function effectiveKeymap(overrides: KeymapOverrides): Keymap {
  const base = defaultKeymap();
  for (const id of ACTION_IDS) {
    const override = overrides[id];
    if (override !== undefined) base[id] = override;
  }
  return base;
}

function overlaps(a: string[], b: string[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function conflictOf(keymap: Keymap, id: ActionId, candidate: string): ActionId | null {
  const seq = sequenceOf(candidate);
  for (const other of ACTION_IDS) {
    if (other === id) continue;
    if (keymap[other].some((key) => overlaps(seq, sequenceOf(key)))) return other;
  }
  return null;
}

export interface MatchState {
  buffer: string[];
  at: number;
}

export const IDLE: MatchState = { buffer: [], at: 0 };

export interface MatchResult {
  state: MatchState;
  action: ActionId | null;
  pending: boolean;
}

function continues(seq: string[], buffer: string[]): boolean {
  return seq.length > buffer.length && overlaps(seq, buffer);
}

function resolve(buffer: string[], keymap: Keymap, now: number): MatchResult | null {
  let prefix = false;
  for (const id of ACTION_IDS) {
    const seqs = keymap[id].map(sequenceOf);
    if (seqs.some((seq) => sameKeys(seq, buffer))) return { state: IDLE, action: id, pending: false };
    if (seqs.some((seq) => continues(seq, buffer))) prefix = true;
  }
  return prefix ? { state: { buffer, at: now }, action: null, pending: true } : null;
}

export function advance(state: MatchState, chord: string, keymap: Keymap, timing: { now: number; timeout?: number }): MatchResult {
  const { now } = timing;
  const timeout = timing.timeout ?? SEQUENCE_TIMEOUT_MS;
  const base = now - state.at > timeout ? [] : state.buffer;
  const direct = resolve([...base, chord], keymap, now);
  if (direct) return direct;
  const restart = base.length > 0 ? resolve([chord], keymap, now) : null;
  return restart ?? { state: IDLE, action: null, pending: false };
}

export interface KeyTarget {
  tagName?: string;
  isContentEditable?: boolean;
  readOnly?: boolean;
}

export function isTypingTarget(target: KeyTarget | null): boolean {
  if (target === null) return false;
  if (target.isContentEditable === true) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  if (target.readOnly === true && (tag === "INPUT" || tag === "TEXTAREA")) return false;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export interface KeyContext {
  target: KeyTarget | null;
  chord: string | null;
  repeat: boolean;
  composing: boolean;
  modalOpen: boolean;
  global?: boolean;
  repeatable?: boolean;
}

export function isRepeatableChord(chord: string | null, keymap: Keymap): boolean {
  if (chord === null) return false;
  return ACTIONS.some((a) => a.repeat === true && keymap[a.id].includes(chord));
}

export function shouldHandle(ctx: KeyContext): boolean {
  if (ctx.chord === null || ctx.composing || ctx.modalOpen) return false;
  if (ctx.repeat && ctx.repeatable !== true) return false;
  return !isTypingTarget(ctx.target) || ctx.chord === "Escape" || ctx.global === true;
}

export function isGlobalChord(chord: string | null, keymap: Keymap): boolean {
  if (chord === null) return false;
  return ACTIONS.some((a) => a.global === true && keymap[a.id].includes(chord));
}

export function continuations(buffer: string[], keymap: Keymap): { chord: string; label: string }[] {
  const out: { chord: string; label: string }[] = [];
  for (const action of ACTIONS) {
    for (const key of keymap[action.id]) {
      const seq = sequenceOf(key);
      if (continues(seq, buffer)) out.push({ chord: seq.slice(buffer.length).join(" "), label: action.label });
    }
  }
  return out;
}

export function closesHelp(id: ActionId): boolean {
  return id !== "help" && id !== "close" && id !== "page.find";
}

const KEY_NAMES: Record<string, string> = {
  Escape: "Esc",
  Space: "Space",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

export function chordLabels(chord: string): string[] {
  const { mods, key } = splitChord(chord);
  const names = mods.map((m) => m.slice(0, -1)).map((m) => `${m.charAt(0).toUpperCase()}${m.slice(1)}`);
  return [...names, KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key)];
}
