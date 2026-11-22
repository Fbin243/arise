import { useEffect, useRef, useState } from "react";
import {
  focusMain,
  focusSearch,
  enterPage,
  focusSidebar,
  historyStep,
  inSidebar,
  moveVertical,
  backTarget,
  focusItemById,
  onListItem,
  toggleSidebarFocus,
  deleteItem,
  openItem,
  togglePreview,
  pageStep,
} from "./list-nav";
import { handleEditKey } from "./edit-mode";
import type { PaletteCommand } from "./palette";
import { startHints } from "./hints";
import { navigate, parseHash, type Tab } from "./router";
import { useSettings, getSettings, updateSettings } from "./settings-store";
import {
  actionOf,
  advance,
  chordOf,
  closesHelp,
  continuations,
  effectiveBindings,
  IDLE,
  isGlobalChord,
  isRepeatableChord,
  SEQUENCE_TIMEOUT_MS,
  shouldHandle,
  type ActionId,
  type Bindings,
  type MatchState,
} from "./shortcuts";

const PROMPT_SELECTOR = "[data-shortcut-target='quest-prompt']";

export interface ShortcutHandlers {
  onHelp: () => void;
  onCloseHelp: () => void;
  onPalette: () => void;
  onModels: () => void;
}

export interface Hint {
  chord: string;
  label: string;
}

export function go(tab: Tab, id: string | null = null): void {
  navigate(tab, id);
  focusMain();
}

export function focusPrompt(): void {
  const existing = document.querySelector<HTMLElement>(PROMPT_SELECTOR);
  if (existing) {
    existing.focus();
    return;
  }
  navigate("quests");
  window.setTimeout(() => {
    const found = document.querySelector<HTMLElement>(PROMPT_SELECTOR);
    found?.focus();
  }, 80);
}

function closeTopmost(): void {
  const focused = document.activeElement;
  if (
    focused instanceof HTMLInputElement ||
    focused instanceof HTMLTextAreaElement ||
    focused instanceof HTMLSelectElement ||
    (focused instanceof HTMLElement && focused.isContentEditable)
  ) {
    focused.blur();
    return;
  }
  if (document.querySelector("dialog[data-shortcut-help][open]") !== null) return;
  const closers = document.querySelectorAll<HTMLElement>("[aria-label^='Close ']");
  const last = closers.item(closers.length - 1);
  if (last) {
    last.click();
    return;
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function back(): void {
  const route = parseHash(window.location.hash);
  if (backTarget()) return;
  if (route.id !== null && !onListItem() && focusItemById(route.id)) return;
  if (route.id !== null && !onListItem()) navigate(route.tab);
  else focusSidebar();
}

function run(id: ActionId, handlers: ShortcutHandlers): void {
  const action = actionOf(id);
  if (action.tab !== null) {
    go(action.tab);
    return;
  }
  switch (id) {
    case "focusPrompt":
      focusPrompt();
      return;
    case "help":
      handlers.onHelp();
      return;
    case "toggleSidebar":
      updateSettings({ sidebarCollapsed: !getSettings().sidebarCollapsed });
      return;
    case "close":
      closeTopmost();
      return;
    case "palette":
    case "palette.cmd":
      handlers.onPalette();
      return;
    case "models":
      handlers.onModels();
      return;
    case "search":
      focusSearch();
      return;
    case "list.next":
      moveVertical(1);
      return;
    case "list.prev":
      moveVertical(-1);
      return;
    case "focusSidebar":
      toggleSidebarFocus();
      return;
    case "sidebar.enter":
      if (inSidebar()) enterPage();
      else openItem();
      return;
    case "hints":
      startHints();
      return;
    case "scroll.down":
      scrollPage(1);
      return;
    case "scroll.up":
      scrollPage(-1);
      return;
    case "sidebar.leave":
      if (inSidebar() || otherModalOpen()) return;
      back();
      return;
    case "history.back":
      historyStep(-1);
      return;
    case "history.forward":
      historyStep(1);
      return;
    case "preview":
      togglePreview();
      return;
    case "list.open":
      openItem();
      return;
    case "delete":
      deleteItem();
      return;
    case "page.next":
      pageStep("Next page");
      return;
    case "page.prev":
      pageStep("Previous page");
      return;
    case "back":
      back();
      return;
    default:
      return;
  }
}

function scrollPage(direction: 1 | -1): void {
  const open = document.querySelector("dialog[open]") ?? document.querySelector("[data-scroll-panel]");
  const panel = open instanceof HTMLElement && open.scrollHeight > open.clientHeight ? open : null;
  const top = ((panel?.clientHeight ?? window.innerHeight) / 2) * direction;
  if (panel) panel.scrollBy({ top });
  else window.scrollBy({ top });
}

export function runCommand(command: PaletteCommand, handlers: Pick<ShortcutHandlers, "onHelp" | "onModels">): void {
  switch (command) {
    case "newQuest":
      focusPrompt();
      return;
    case "models":
      handlers.onModels();
      return;
    case "sidebar":
      updateSettings({ sidebarCollapsed: !getSettings().sidebarCollapsed });
      return;
    case "help":
      handlers.onHelp();
      return;
    case "customise":
      go("settings");
      return;
  }
}

function consumedByField(event: KeyboardEvent, chord: string | null): boolean {
  return !event.isComposing && handleEditKey(event, chord);
}

function acceptedBindings(event: KeyboardEvent, chord: string | null, bindings: Bindings): Bindings | null {
  const target = event.target instanceof HTMLElement ? event.target : null;
  const modalOpen = otherModalOpen();
  const active = modalOpen ? scopedBindings(bindings) : bindings;
  const handled = shouldHandle({
    target,
    chord,
    repeat: event.repeat,
    composing: event.isComposing,
    modalOpen: modalOpen && !scopedChord(chord, active),
    global: isGlobalChord(chord, active),
    repeatable: isRepeatableChord(chord, active),
  });
  return handled && !captured(event.target) ? active : null;
}

function captured(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("[data-capture='true']") !== null;
}

const MODAL_ACTIONS: readonly ActionId[] = [
  "list.next",
  "list.prev",
  "sidebar.enter",
  "sidebar.leave",
  "hints",
  "scroll.down",
  "scroll.up",
  "search",
  "page.next",
  "page.prev",
];

function scopedBindings(bindings: Bindings): Bindings {
  const next = { ...bindings };
  for (const id of Object.keys(next) as ActionId[]) if (!MODAL_ACTIONS.includes(id)) next[id] = null;
  return next;
}

function scopedChord(chord: string | null, bindings: Bindings): boolean {
  return chord !== null && MODAL_ACTIONS.some((id) => bindings[id]?.split(" ")[0] === chord);
}

function otherModalOpen(): boolean {
  return document.querySelector("dialog[open]:not([data-shortcut-help])") !== null;
}

interface Machine {
  state: { current: MatchState };
  timer: { current: number | null };
  setHint: (hint: Hint[] | null) => void;
  handlers: ShortcutHandlers;
}

function clearHint(m: Machine): void {
  if (m.timer.current !== null) window.clearTimeout(m.timer.current);
  m.timer.current = null;
  m.setHint(null);
}

function onChord(m: Machine, event: KeyboardEvent, bindings: Bindings): void {
  const chord = chordOf(event);
  if (consumedByField(event, chord)) return;
  const active = acceptedBindings(event, chord, bindings);
  if (active === null || chord === null) return;
  const result = advance(m.state.current, chord, active, { now: Date.now() });
  m.state.current = result.state;
  if (result.action === null && !result.pending) {
    clearHint(m);
    return;
  }
  event.preventDefault();
  clearHint(m);
  if (result.action === null) {
    m.setHint(continuations(result.state.buffer, active));
    m.timer.current = window.setTimeout(() => clearHint(m), SEQUENCE_TIMEOUT_MS);
    return;
  }
  if (closesHelp(result.action)) m.handlers.onCloseHelp();
  run(result.action, m.handlers);
}

export function useShortcuts(handlers: ShortcutHandlers): Hint[] | null {
  const settings = useSettings();
  const state = useRef<MatchState>(IDLE);
  const timer = useRef<number | null>(null);
  const [hint, setHint] = useState<Hint[] | null>(null);
  const { shortcutsEnabled, shortcuts } = settings;
  const { onHelp, onCloseHelp, onPalette, onModels } = handlers;
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const bindings = effectiveBindings(shortcuts);
    const machine: Machine = { state, timer, setHint, handlers: { onHelp, onCloseHelp, onPalette, onModels } };
    const onKey = (event: KeyboardEvent) => onChord(machine, event, bindings);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      state.current = IDLE;
      clearHint(machine);
    };
  }, [shortcutsEnabled, shortcuts, onHelp, onCloseHelp, onPalette, onModels]);
  return hint;
}
