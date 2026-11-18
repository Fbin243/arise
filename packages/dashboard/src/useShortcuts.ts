import { useEffect, useRef } from "react";
import { navigate } from "./router";
import { useSettings, getSettings, updateSettings } from "./settingsStore";
import { actionOf, advance, chordOf, closesHelp, effectiveBindings, IDLE, shouldHandle, type ActionId, type MatchState } from "./shortcuts";

const PROMPT_SELECTOR = "[data-shortcut-target='quest-prompt']";

function focusPrompt(): void {
  const existing = document.querySelector<HTMLElement>(PROMPT_SELECTOR);
  if (existing) {
    existing.focus();
    return;
  }
  navigate("quests");
  window.setTimeout(() => document.querySelector<HTMLElement>(PROMPT_SELECTOR)?.focus(), 80);
}

function closeTopmost(): void {
  if (document.querySelector("dialog[data-shortcut-help][open]") !== null) return;
  const closers = document.querySelectorAll<HTMLElement>("[aria-label^='Close ']");
  const last = closers.item(closers.length - 1);
  if (last) {
    last.click();
    return;
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function run(id: ActionId, onHelp: () => void): void {
  const action = actionOf(id);
  if (action.tab !== null) {
    navigate(action.tab);
    return;
  }
  if (id === "focusPrompt") focusPrompt();
  else if (id === "help") onHelp();
  else if (id === "toggleSidebar") updateSettings({ sidebarCollapsed: !getSettings().sidebarCollapsed });
  else if (id === "close") closeTopmost();
}

function captured(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("[data-capture='true']") !== null;
}

function otherModalOpen(): boolean {
  return document.querySelector("dialog[open]:not([data-shortcut-help])") !== null;
}

export function useShortcuts(onHelp: () => void, onCloseHelp: () => void): void {
  const settings = useSettings();
  const state = useRef<MatchState>(IDLE);
  const { shortcutsEnabled, shortcuts } = settings;
  useEffect(() => {
    if (!shortcutsEnabled) return undefined;
    const bindings = effectiveBindings(shortcuts);
    const onKey = (event: KeyboardEvent) => {
      const chord = chordOf(event);
      const target = event.target instanceof HTMLElement ? event.target : null;
      const modalOpen = otherModalOpen();
      if (captured(event.target) || !shouldHandle({ target, chord, repeat: event.repeat, composing: event.isComposing, modalOpen })) return;
      if (chord === null) return;
      const result = advance(state.current, chord, bindings, Date.now());
      state.current = result.state;
      if (result.action === null && !result.pending) return;
      event.preventDefault();
      if (result.action === null) return;
      if (closesHelp(result.action)) onCloseHelp();
      run(result.action, onHelp);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      state.current = IDLE;
    };
  }, [shortcutsEnabled, shortcuts, onHelp, onCloseHelp]);
}
