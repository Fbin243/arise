import { updateSettings } from "./settings-store";

const PREVIEW_KEY = "arise.preview";

export function previewing(): boolean {
  try {
    return window.localStorage.getItem(PREVIEW_KEY) !== "off";
  } catch {
    return true;
  }
}

export function togglePreview(): void {
  try {
    window.localStorage.setItem(PREVIEW_KEY, previewing() ? "off" : "on");
  } catch (error) {
    void error;
  }
}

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
  if (!previewing()) return;
  if (href === null || target.getAttribute("aria-current") === "page") return;
  const now = Date.now();
  if (now - lastStep < SIDEBAR_BURST_MS) window.location.replace(href);
  else window.location.hash = href;
  lastStep = now;
}

export function enterPage(): void {
  const active = document.activeElement;
  if (!previewing() && active instanceof HTMLAnchorElement && active.closest(SIDEBAR) !== null) active.click();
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

export function moveVertical(delta: number): void {
  moveItem(delta);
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
  const next = list[stepNav(list.length, currentItem(list), delta)];
  if (next === undefined) return;
  if (!isNative(next) && !next.hasAttribute("tabindex")) next.setAttribute("tabindex", "-1");
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
  if (previewing() && next.hasAttribute("data-nav-preview")) openItem();
}

const memory = new Map<string, string>();
const RESTORE_TRIES = 12;
const RESTORE_DELAY_MS = 60;

export function itemIdOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  const id = target.closest<HTMLElement>(ITEM)?.getAttribute("data-nav-item") ?? "";
  return id === "" ? null : id;
}

export function rememberItem(tab: string, id: string): void {
  memory.set(tab, id);
}

export function recallItem(tab: string): string | null {
  return memory.get(tab) ?? null;
}

export function restoreItem(tab: string, tries = RESTORE_TRIES): void {
  const wanted = recallItem(tab);
  if (wanted === null) {
    focusMain();
    return;
  }
  const list = items();
  const target = list.find((el) => el.getAttribute("data-nav-item") === wanted);
  if (target === undefined) {
    if (tries > 0) {
      window.setTimeout(() => restoreItem(tab, tries - 1), RESTORE_DELAY_MS);
      return;
    }
    const first = list[0];
    if (first === undefined) {
      focusMain();
      return;
    }
    if (!isNative(first) && !first.hasAttribute("tabindex")) first.setAttribute("tabindex", "-1");
    first.focus({ preventScroll: true });
    return;
  }
  if (!isNative(target) && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
}

export function focusItemById(id: string): boolean {
  const target = items().find((el) => el.getAttribute("data-nav-item") === id);
  if (target === undefined) return false;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
  return true;
}

export function onListItem(): boolean {
  return currentItem(items()) >= 0;
}

export function openItem(): void {
  const list = items();
  const item = list[currentItem(list)];
  if (item === undefined) return;
  const target = isNative(item) ? item : item.querySelector<HTMLElement>(OPEN);
  target?.click();
}

const DELETE = "[data-delete]";

function enabled(el: HTMLElement): boolean {
  return !(el instanceof HTMLButtonElement && el.disabled);
}

export function deleteItem(): void {
  const list = items();
  const item = list[currentItem(list)];
  const own = item?.querySelector<HTMLElement>(DELETE);
  const target = own ?? scoped(DELETE).find((el) => el.closest(ITEM) === null && visible(el));
  if (target !== undefined && enabled(target)) target.click();
}

export function focusSearch(): void {
  const input = scoped("input[type='search']")[0];
  if (!(input instanceof HTMLInputElement)) return;
  input.focus();
  input.select();
}

export function pageStep(label: "Next page" | "Previous page"): void {
  const buttons = scoped(`button[aria-label='${label}']`);
  buttons.find((b) => !b.matches(":disabled") && visible(b))?.click();
}

export function focusMain(): void {
  window.setTimeout(() => document.getElementById("main")?.focus({ preventScroll: true }), 60);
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
