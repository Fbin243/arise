import { updateSettings } from "./settings-store";
import { parseHash } from "./router";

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
  const active = document.activeElement;
  const region = active instanceof HTMLElement ? active.closest<HTMLElement>("[data-nav-scope]") : null;
  return dialogs.item(dialogs.length - 1) ?? region ?? document;
}

function scoped(selector: string): HTMLElement[] {
  const root = scopeOf();
  if (root === document) return [...document.querySelectorAll<HTMLElement>(`${MAIN} ${selector}`)];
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
let lastStep = 0;
let cancelTransfer: (() => void) | null = null;
let mainFocusTimer: number | null = null;

function cancelPendingFocus(): void {
  cancelTransfer?.();
  cancelTransfer = null;
  if (mainFocusTimer !== null) window.clearTimeout(mainFocusTimer);
  mainFocusTimer = null;
}

function focusRow(target: HTMLElement, preview = false): void {
  if (!isNative(target) && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  focusNavigation(target);
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (preview && target.hasAttribute("data-nav-preview")) openItem();
}

function focusNavigation(target: HTMLElement): void {
  if (document.activeElement === target && target.hasAttribute("data-keyboard-focus")) return;
  for (const previous of document.querySelectorAll("[data-keyboard-focus]")) previous.removeAttribute("data-keyboard-focus");
  target.setAttribute("data-keyboard-focus", "");
  target.addEventListener("blur", () => target.removeAttribute("data-keyboard-focus"), { once: true });
  target.focus({ preventScroll: true });
}

function transferToList(tab: string, preview: boolean): void {
  cancelPendingFocus();
  const main = document.getElementById("main");
  if (!main) return;
  const origin = document.activeElement;
  const wanted = parseHash(window.location.hash).id ?? recallItem(tab);
  const finish = (): void => cancelPendingFocus();
  const attempt = (): void => {
    if (scopeOf() !== document) return finish();
    if (parseHash(window.location.hash).tab !== tab) return finish();
    if (main.getAttribute("data-nav-page") !== tab) return;
    const list = items();
    const target = list.find((item) => item.getAttribute("aria-current") === "true")
      ?? list.find((item) => item.getAttribute("data-nav-item") === wanted) ?? list[0];
    if (target) {
      finish();
      focusRow(target, preview);
    } else if (!main.querySelector('[aria-busy="true"]')) {
      finish();
      focusMainNow();
    }
  };
  const observer = new MutationObserver(attempt);
  const onFocus = (): void => {
    if (document.activeElement !== origin) finish();
  };
  const timer = window.setTimeout(() => {
    finish();
    if (parseHash(window.location.hash).tab === tab && document.activeElement === origin) focusMainNow();
  }, 10_000);
  cancelTransfer = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    document.removeEventListener("focusin", onFocus);
    document.removeEventListener("pointerdown", finish, true);
    document.removeEventListener("keydown", finish, true);
  };
  observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-nav-page", "aria-busy"] });
  document.addEventListener("focusin", onFocus);
  document.addEventListener("pointerdown", finish, true);
  document.addEventListener("keydown", finish, true);
  attempt();
}

function sidebarLinks(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`${SIDEBAR} a`)].filter(visible);
}

export function inSidebar(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && active.closest(SIDEBAR) !== null;
}

export function stepSidebar(to: number | "first" | "last"): void {
  cancelPendingFocus();
  const links = sidebarLinks();
  const active = document.activeElement;
  const at = active === null ? -1 : (links as Element[]).indexOf(active);
  const jumps: Record<string, number> = { first: 0, last: links.length - 1 };
  const index = typeof to === "number" ? stepNav(links.length, at, to) : (jumps[to] ?? 0);
  const target = links[index];
  if (target === undefined) return;
  focusNavigation(target);
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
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
  const tab = active instanceof HTMLAnchorElement && active.closest(SIDEBAR)
    ? parseHash(active.getAttribute("href") ?? "").tab : parseHash(window.location.hash).tab;
  if (!previewing() && active instanceof HTMLAnchorElement && active.closest(SIDEBAR) !== null) active.click();
  transferToList(tab, previewing());
}

function focusMainNow(): void {
  const main = document.getElementById("main");
  if (main) focusNavigation(main);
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
  cancelPendingFocus();
  if (inSidebar()) {
    stepSidebar(delta);
    return;
  }
  const list = items();
  const next = list[stepNav(list.length, currentItem(list), delta)];
  if (next === undefined) return;
  focusRow(next, previewing());
}

const memory = new Map<string, string>();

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

export function restoreItem(tab: string): void {
  transferToList(tab, false);
}

export function focusItemById(id: string): boolean {
  const target = items().find((el) => el.getAttribute("data-nav-item") === id);
  if (target === undefined) return false;
  cancelPendingFocus();
  focusRow(target);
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

export function focusSearchResults(input: HTMLElement): void {
  cancelPendingFocus();
  const root = input.closest<HTMLElement>("[data-search-scope], dialog, #main");
  const first = [...(root?.querySelectorAll<HTMLElement>(ITEM) ?? [])].find(visible);
  if (first) focusRow(first);
  else input.blur();
}

export function pageStep(label: "Next page" | "Previous page"): void {
  const buttons = scoped(`:is(button, [role='button'])[aria-label='${label}']`);
  buttons.find((b) => !b.matches(":disabled, [aria-disabled='true']") && visible(b))?.click();
}

export function focusMain(): void {
  cancelPendingFocus();
  mainFocusTimer = window.setTimeout(() => {
    mainFocusTimer = null;
    focusMainNow();
  }, 60);
}

export function toggleSidebarFocus(): void {
  if (inSidebar()) {
    enterPage();
    return;
  }
  focusSidebar();
}

export function focusSidebar(): void {
  cancelPendingFocus();
  const open = (): void => {
    const links = [...document.querySelectorAll<HTMLElement>("nav[aria-label='Main'] a")].filter(visible);
    const target = links.find((a) => a.getAttribute("aria-current") === "page") ?? links[0];
    if (target) focusNavigation(target);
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
