import { useEffect, useRef, useState } from "react";
import {
  focusMain,
  focusSearch,
  moveControl,
  enterPage,
  focusSidebar,
  historyStep,
  inSidebar,
  moveHorizontal,
  moveVertical,
  backTarget,
  toggleSidebarFocus,
  openItem,
  pageStep,
} from "./listNav";
import { focusEditing, handleEditKey, installEditMode } from "./editMode";
import type { PaletteCommand } from "./palette";
import { startHints } from "./hints";
import { navigate, parseHash, type Tab } from "./router";
import { useSettings, getSettings, updateSettings } from "./settingsStore";
import {
  actionOf,
  advance,
  chordOf,
  closesHelp,
  continuations,
  effectiveBindings,
  IDLE,
  isGlobalChord,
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
    focusEditing(existing);
    return;
  }
  navigate("quests");
  window.setTimeout(() => {
    const found = document.querySelector<HTMLElement>(PROMPT_SELECTOR);
    if (found) focusEditing(found);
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
  if (backTarget()) return;
  const route = parseHash(window.location.hash);
  if (route.id !== null) go(route.tab);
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
    case "control.next":
      moveControl(1);
      return;
    case "control.prev":
      moveControl(-1);
      return;
    case "focusSidebar":
      toggleSidebarFocus();
      return;
    case "sidebar.enter":
      if (inSidebar()) enterPage();
      else if (!moveHorizontal("right")) openItem();
      return;
    case "hints":
      startHints();
      return;
    case "sidebar.leave":
      if (inSidebar() || moveHorizontal("left") || otherModalOpen()) return;
      if (backTarget()) return;
      if (parseHash(window.location.hash).id !== null) back();
      else focusSidebar();
      return;
    case "history.back":
      historyStep(-1);
      return;
    case "history.forward":
      historyStep(1);
      return;
    case "list.open":
      openItem();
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
  });
  return handled && !captured(event.target) ? active : null;
}

function captured(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("[data-capture='true']") !== null;
}

const MODAL_ACTIONS: readonly ActionId[] = [
  "list.next",
  "list.prev",
  "control.next",
  "control.prev",
  "sidebar.enter",
  "sidebar.leave",
  "hints",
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

export function useShortcuts(handlers: ShortcutHandlers): Hint[] | null {
  const settings = useSettings();
  const state = useRef<MatchState>(IDLE);
  const timer = useRef<number | null>(null);
  const [hint, setHint] = useState<Hint[] | null>(null);
  const { shortcutsEnabled, shortcuts } = settings;
  const { onHelp, onCloseHelp, onPalette, onModels } = handlers;
  useEffect(() => {
    if (!shortcutsEnabled) return undefined;
    const bindings = effectiveBindings(shortcuts);
    const clear = () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      setHint(null);
    };
    const uninstall = installEditMode();
    const onKey = (event: KeyboardEvent) => {
      const chord = chordOf(event);
      if (consumedByField(event, chord)) return;
      const active = acceptedBindings(event, chord, bindings);
      if (active === null || chord === null) return;
      const result = advance(state.current, chord, active, Date.now());
      state.current = result.state;
      if (result.action === null && !result.pending) {
        clear();
        return;
      }
      event.preventDefault();
      if (result.action === null) {
        clear();
        setHint(continuations(result.state.buffer, active));
        timer.current = window.setTimeout(clear, SEQUENCE_TIMEOUT_MS);
        return;
      }
      clear();
      if (closesHelp(result.action)) onCloseHelp();
      run(result.action, { onHelp, onCloseHelp, onPalette, onModels });
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      uninstall();
      state.current = IDLE;
      clear();
    };
  }, [shortcutsEnabled, shortcuts, onHelp, onCloseHelp, onPalette, onModels]);
  return hint;
}
