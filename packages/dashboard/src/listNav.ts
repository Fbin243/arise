import { updateSettings } from "./settingsStore";

const ITEM = "[data-nav-item]";
const OPEN = "[data-nav-open]";
const MAIN = "#main";

export function stepNav(count: number, current: number, delta: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

function visible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0;
}

function items(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`${MAIN} ${ITEM}`)].filter(visible);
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
}

export function openItem(): void {
  const list = items();
  const item = list[currentItem(list)];
  if (item === undefined) return;
  const target = isNative(item) ? item : item.querySelector<HTMLElement>(OPEN);
  target?.click();
}

export function focusSearch(): void {
  const input = document.querySelector<HTMLInputElement>(`${MAIN} input[type='search']`);
  if (input === null) return;
  input.focus();
  input.select();
}

export function pageStep(label: "Next page" | "Previous page"): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`${MAIN} button[aria-label='${label}']`)];
  buttons.find((b) => !b.disabled && visible(b))?.click();
}

export function focusMain(): void {
  window.setTimeout(() => document.getElementById("main")?.focus({ preventScroll: true }), 60);
}

const CONTROLS = "button, a[href], input, select, textarea, [tabindex='0'], [data-nav-item]";

function controls(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`${MAIN} :is(${CONTROLS})`)].filter(
    (el) => visible(el) && !el.matches(":disabled") && el.getAttribute("tabindex") !== "-1" && !el.closest("[inert]"),
  );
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
