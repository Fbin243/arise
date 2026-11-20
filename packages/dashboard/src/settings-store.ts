import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, SETTINGS_KEY, type Settings, type StorageLike } from "./settings";
import type { ActionId } from "./shortcuts";

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let current: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  if (current === null) current = typeof window === "undefined" ? DEFAULT_SETTINGS : loadSettings(browserStorage());
  return current;
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function replaceSettings(next: Settings): void {
  current = next;
  saveSettings(browserStorage(), next);
  emit();
}

export function updateSettings(patch: Partial<Settings>): void {
  replaceSettings({ ...getSettings(), ...patch });
}

export function resetSettings(): void {
  replaceSettings(DEFAULT_SETTINGS);
}

export function setShortcut(id: ActionId, value: string | null | undefined): void {
  const next = { ...getSettings().shortcuts };
  if (value === undefined) delete next[id];
  else next[id] = value;
  updateSettings({ shortcuts: next });
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== SETTINGS_KEY && event.key !== null) return;
    current = loadSettings(browserStorage());
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, () => DEFAULT_SETTINGS);
}
