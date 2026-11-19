import { focusEditing } from "./editMode";
import { updateSettings } from "./settingsStore";

const ITEM = "[data-nav-item]";
const OPEN = "[data-nav-open]";
const MAIN = "#main";
const DIALOG = "dialog[open]:not([data-shortcut-help]):not([aria-label='Command palette'])";

export function scopeOf(): HTMLElement | Document {
  const dialogs = document.querySelectorAll<HTMLElement>(DIALOG);
  return dialogs.item(dialogs.length - 1) ?? document;
}

function scoped(selector: string): HTMLElement[] {
  const root = scopeOf();
  if (root instanceof Document) return [...document.querySelectorAll<HTMLElement>(`${MAIN} ${selector}`)];
  return [...root.querySelectorAll<HTMLElement>(selector)];
}

export function stepNav(count: number, current: number, delta: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0;
}

function items(): HTMLElement[] {
  return scoped(ITEM).filter(visible);
}

function currentItem(list: HTMLElement[]): number {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return -1;
  return list.findIndex((el) => el === active || el.contains(active));
}

function isNative(el: HTMLElement): boolean {
  return el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement;
}

const SIDEBAR = "nav[aria-label='Main']";
const SIDEBAR_BURST_MS = 1200;
const PAGE_DELAY_MS = 60;
let lastStep = 0;

function sidebarLinks(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`${SIDEBAR} a`)].filter(visible);
}

export function inSidebar(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && active.closest(SIDEBAR) !== null;
}

export function stepSidebar(to: number | "first" | "last"): void {
  const links = sidebarLinks();
  const active = document.activeElement;
  const at = active === null ? -1 : (links as Element[]).indexOf(active);
  const jumps: Record<string, number> = { first: 0, last: links.length - 1 };
  const index = typeof to === "number" ? stepNav(links.length, at, to) : (jumps[to] ?? 0);
  const target = links[index];
  if (target === undefined) return;
  target.focus();
  const href = target.getAttribute("href");
  if (href === null || target.getAttribute("aria-current") === "page") return;
  const now = Date.now();
  if (now - lastStep < SIDEBAR_BURST_MS) window.location.replace(href);
  else window.location.hash = href;
  lastStep = now;
}

export function enterPage(): void {
  window.setTimeout(() => {
    const first = items()[0];
    if (first === undefined) {
      focusMainNow();
      return;
    }
    if (!isNative(first) && !first.hasAttribute("tabindex")) first.setAttribute("tabindex", "-1");
    first.focus({ preventScroll: true });
  }, PAGE_DELAY_MS);
}

function focusMainNow(): void {
  document.getElementById("main")?.focus({ preventScroll: true });
}

export type Direction = "left" | "right" | "up" | "down";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function pickDirection(boxes: readonly Box[], from: number, direction: Direction): number {
  const origin = boxes[from];
  if (origin === undefined) return -1;
  const ox = origin.left + origin.width / 2;
  const oy = origin.top + origin.height / 2;
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  boxes.forEach((box, index) => {
    if (index === from) return;
    const dx = box.left + box.width / 2 - ox;
    const dy = box.top + box.height / 2 - oy;
    const sameRow = Math.abs(dy) < Math.max(origin.height, box.height) / 2;
    const scores: Record<Direction, number> = {
      right: dx > 1 && sameRow ? dx + Math.abs(dy) * 3 : Number.POSITIVE_INFINITY,
      left: dx < -1 && sameRow ? -dx + Math.abs(dy) * 3 : Number.POSITIVE_INFINITY,
      down: dy > 1 && !sameRow ? dy + Math.abs(dx) * 2 : Number.POSITIVE_INFINITY,
      up: dy < -1 && !sameRow ? -dy + Math.abs(dx) * 2 : Number.POSITIVE_INFINITY,
    };
    const score = scores[direction];
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

function spatialControls(): HTMLElement[] {
  const all = controls();
  const cards = all.filter((el) => el.hasAttribute("data-nav-item") && !isNative(el));
  const active = document.activeElement;
  if (active instanceof HTMLElement && cards.includes(active)) {
    return all.filter((el) => cards.includes(el) || !cards.some((card) => card.contains(el)));
  }
  return all.filter((el) => !cards.includes(el));
}

function focusEl(el: HTMLElement): void {
  if (!isNative(el) && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
}

export function moveSpatial(direction: Direction): boolean {
  const list = spatialControls();
  const active = document.activeElement;
  const at = active instanceof HTMLElement ? list.findIndex((el) => el === active || el.contains(active)) : -1;
  if (at < 0) {
    const first = list[0];
    if (first === undefined) return false;
    focusEl(first);
    return true;
  }
  const target = list[pickDirection(list.map(boxOf), at, direction)];
  if (target === undefined) return false;
  focusEl(target);
  return true;
}

export function moveVertical(delta: number): void {
  if (inSidebar()) {
    stepSidebar(delta);
    return;
  }
  if (!moveSpatial(delta > 0 ? "down" : "up")) moveItem(delta);
}

export function moveHorizontal(direction: "left" | "right"): boolean {
  if (inSidebar()) return false;
  return moveSpatial(direction);
}

export function backTarget(): boolean {
  const button = scoped("[data-back]")[0] ?? null;
  if (button === null) return false;
  button.click();
  return true;
}

export function moveItem(delta: number): void {
  if (inSidebar()) {
    stepSidebar(delta);
    return;
  }
  const list = items();
  if (list.length === 0) {
    moveControl(delta);
    return;
  }
  const next = list[stepNav(list.length, currentItem(list), delta)];
  if (next === undefined) return;
  if (!isNative(next) && !next.hasAttribute("tabindex")) next.setAttribute("tabindex", "-1");
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
}

export function openItem(): void {
  const list = items();
  const item = list[currentItem(list)];
  if (item === undefined) return;
  const target = isNative(item) ? item : item.querySelector<HTMLElement>(OPEN);
  target?.click();
}

export function focusSearch(): void {
  const input = scoped("input[type='search']")[0];
  if (!(input instanceof HTMLInputElement)) return;
  focusEditing(input);
  input.select();
}

export function pageStep(label: "Next page" | "Previous page"): void {
  const buttons = scoped(`button[aria-label='${label}']`);
  buttons.find((b) => !b.matches(":disabled") && visible(b))?.click();
}

export function focusMain(): void {
  window.setTimeout(() => document.getElementById("main")?.focus({ preventScroll: true }), 60);
}

const CONTROLS = "button, a[href], input, select, textarea, [tabindex='0'], [data-nav-item]";

function reachable(el: HTMLElement): boolean {
  return visible(el) && !el.matches(":disabled") && el.getAttribute("tabindex") !== "-1" && !el.closest("[inert]");
}

function controls(): HTMLElement[] {
  const root = scopeOf();
  if (!(root instanceof Document)) return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(reachable);
  return [...document.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (el) => reachable(el) && el.closest(SIDEBAR) === null && !el.hasAttribute("data-skip"),
  );
}

function boxOf(el: HTMLElement): DOMRect {
  const label = el instanceof HTMLInputElement && el.type === "radio" ? el.closest("label") : null;
  return (label ?? el).getBoundingClientRect();
}

export function moveControl(delta: number): void {
  const list = controls();
  const active = document.activeElement;
  const at = active instanceof HTMLElement ? list.findIndex((el) => el === active || el.contains(active)) : -1;
  const next = list[stepNav(list.length, at, delta)];
  if (next === undefined) return;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
}

export function toggleSidebarFocus(): void {
  if (inSidebar()) {
    enterPage();
    return;
  }
  focusSidebar();
}

export function focusSidebar(): void {
  const open = (): void => {
    const links = [...document.querySelectorAll<HTMLElement>("nav[aria-label='Main'] a")].filter(visible);
    const target = links.find((a) => a.getAttribute("aria-current") === "page") ?? links[0];
    target?.focus();
  };
  if (document.querySelector("nav[aria-label='Main']")?.closest("aside")?.classList.contains("hidden")) {
    updateSettings({ sidebarCollapsed: false });
    window.setTimeout(open, 60);
    return;
  }
  open();
}

export function historyStep(delta: 1 | -1): void {
  window.history.go(delta);
}
