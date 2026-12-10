import type { Settings } from "./settings";
import { effectiveKeymap, isActionId } from "./keymap";

export function iconTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest("button");
  if (!button || button.getAttribute("data-tooltip") === "") return null;
  const compact = button.matches("[data-icon-button], .icon-action") || button.querySelector(":scope > [data-icon-action]");
  if (compact) return button;
  if (!button.querySelector("svg") || !button.hasAttribute("aria-label")) return null;
  const content = button.cloneNode(true);
  if (!(content instanceof HTMLElement)) return null;
  for (const node of content.querySelectorAll("svg, .sr-only, [hidden], [aria-hidden=true]")) node.remove();
  if (content.textContent?.trim()) return null;
  return button;
}

export function tooltipLabel(target: HTMLElement): string {
  return target.getAttribute("data-tooltip") ?? target.getAttribute("title")
    ?? target.getAttribute("aria-label") ?? target.querySelector("[data-icon-action]")?.getAttribute("title")
    ?? target.textContent?.trim() ?? "";
}

export function tooltipBindings(target: HTMLElement, settings: Settings): string[] {
  const marker = target.querySelector("[data-icon-action]");
  const actions = target.getAttribute("data-shortcut-action") ?? marker?.getAttribute("data-shortcut-action");
  if (actions !== null && actions !== undefined) {
    const ids = actions.split(" ").filter(isActionId);
    const aliases = ids.includes("close") ? ["Escape", "ctrl+c"] : [];
    if (!settings.keymapEnabled) return aliases;
    const keymap = effectiveKeymap(settings.keymap);
    return [...new Set([...aliases, ...ids.flatMap((id) => keymap[id])])];
  }
  return (target.getAttribute("aria-keyshortcuts") ?? "").split(" ").filter(Boolean)
    .map((binding) => binding.replaceAll("Control+", "ctrl+").replaceAll("Meta+", "meta+").replaceAll("Shift+", "shift+").replaceAll("Alt+", "alt+"));
}

export function tooltipPosition(anchor: DOMRect, size: { width: number; height: number }, viewport: { width: number; height: number }) {
  const left = Math.max(8, Math.min(anchor.left + (anchor.width - size.width) / 2, viewport.width - size.width - 8));
  const below = anchor.bottom + 8;
  const top = below + size.height <= viewport.height - 8 ? below : Math.max(8, anchor.top - size.height - 8);
  return { left, top };
}
